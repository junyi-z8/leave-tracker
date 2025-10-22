"use client";
import React, { useEffect, useMemo, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CalendarDays, Plus, Trash2, Download, Upload, ChevronLeft, ChevronRight } from "lucide-react";

/**
 * Leave Tracker App (Full Preview)
 * - Fix: Start/End date pickers on separate rows to avoid overlap
 * - Policy: Annual leave carry-forward up to 5 days; usable only Jan 1 – Mar 31 of next year
 */

// ================= Utils =================
// 本地无时区偏移的安全格式化，避免 UTC 偏移导致的前一天/后一天问题
const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = () => fmt(new Date());

function isValidYMD(s: string) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ""); }
function safeYMD(s?: string) { return isValidYMD(s || "") ? (s as string) : today(); }

function parseYMD(s: string) {
  if (!isValidYMD(s)) return new Date();
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function diffBusinessDays(start: string, end: string, includeWeekends: boolean) {
  const s = parseYMD(start);
  const e = parseYMD(end);
  if (e < s) return 0;
  let days = 0; const c = new Date(s);
  while (c <= e) {
    const dow = c.getDay();
    if (includeWeekends || (dow !== 0 && dow !== 6)) days += 1;
    c.setDate(c.getDate() + 1);
  }
  return days;
}

// 入职周年算法：每到入职纪念日 +1 年
function serviceYearsByAnniversary(joinDate: string, refDate: Date) {
  const jd = parseYMD(safeYMD(joinDate));
  let years = refDate.getFullYear() - jd.getFullYear();
  const anniversary = new Date(refDate.getFullYear(), jd.getMonth(), jd.getDate());
  if (refDate < anniversary) years -= 1;
  return Math.max(0, years);
}

// MOM 年假最低线：第1年7天、2年8天……8年及以上 14 天
function annualLeaveByMOM(serviceYears: number) { return Math.min(14, 6 + serviceYears + 1); }

function entitlementForYear(emp: Employee, year: number) {
  const refDate = new Date(year, 11, 31);
  const serviceYears = serviceYearsByAnniversary(emp.joinDate, refDate);
  const ent: Record<LeaveKey, number | Infinity> = {
    annual: annualLeaveByMOM(serviceYears),
    birthday: 1,
    compassionate: Infinity,
    hospitalisation: 60,
    medical: 14,
    unpaid: Infinity,
  } as any;
  return ent;
}

function usedDaysForYear(logs: LeaveLog[], year: number) {
  const res: Record<LeaveKey, number> = { annual:0, birthday:0, compassionate:0, hospitalisation:0, medical:0, unpaid:0 };
  for (const log of logs) {
    const s = parseYMD(log.startDate); const e = parseYMD(log.endDate);
    const yearStart = new Date(year, 0, 1); const yearEnd = new Date(year, 11, 31);
    const a = s < yearStart ? yearStart : s; const b = e > yearEnd ? yearEnd : e;
    if (a <= b) res[log.type] += diffBusinessDays(fmt(a), fmt(b), log.includeWeekends);
  }
  return res;
}

// ===== Carry-forward helpers =====
function countDaysOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date, includeWeekends: boolean){
  const s = aStart > bStart ? aStart : bStart;
  const e = aEnd < bEnd ? aEnd : bEnd;
  if (e < s) return 0;
  let days = 0; const c = new Date(s);
  while (c <= e) {
    const dow = c.getDay();
    if (includeWeekends || (dow !== 0 && dow !== 6)) days += 1;
    c.setDate(c.getDate() + 1);
  }
  return days;
}

function carryForwardFromPrevYear(emp: Employee, logs: LeaveLog[], year: number){
  const prevYear = year - 1;
  const entPrev = entitlementForYear(emp, prevYear).annual as number;
  const usedPrev = usedDaysForYear(logs, prevYear).annual;
  const prevRemain = Math.max(0, entPrev - usedPrev);
  return Math.min(5, prevRemain); // 最多结转 5 天
}

function remainingForYear(emp: Employee, empLogs: LeaveLog[], year: number) {
  const ent = entitlementForYear(emp, year);
  const used = usedDaysForYear(empLogs, year);

  // 结转只允许在次年 Q1 使用（1/1 ~ 3/31）
  const carryEligible = carryForwardFromPrevYear(emp, empLogs, year);
  const q1Start = new Date(year, 0, 1);
  const q1End   = new Date(year, 2, 31);
  let usedAnnualQ1 = 0;
  for (const l of empLogs) {
    if (l.type !== 'annual') continue;
    const s = parseYMD(l.startDate); const e = parseYMD(l.endDate);
    usedAnnualQ1 += countDaysOverlap(s, e, q1Start, q1End, l.includeWeekends);
  }
  const carryUsedInQ1 = Math.min(carryEligible, usedAnnualQ1);

  const rem: Record<LeaveKey, number | Infinity> = { ...ent };
  (Object.keys(rem) as LeaveKey[]).forEach(k => {
    if (rem[k] !== Infinity) rem[k] = Math.max(0, (rem[k] as number) - (used[k] || 0));
  });

  // 用“Q1 实际使用的结转”回补年假余额（未使用结转不进入余额）
  if (rem.annual !== Infinity) {
    const base = ent.annual as number;
    const usedTotal = used.annual || 0;
    rem.annual = Math.max(0, base - (usedTotal - carryUsedInQ1));
  }

  // MOM 按比例提示（保留原逻辑）
  const yStart = new Date(year, 0, 1); const yEnd = new Date(year, 11, 31);
  const start = parseYMD(emp.joinDate) > yStart ? parseYMD(emp.joinDate) : yStart;
  let completedMonths = 0; {
    const cursor = new Date(start);
    while (true) {
      const next = new Date(cursor.getFullYear(), cursor.getMonth()+1, cursor.getDate());
      if (next > yEnd) break; completedMonths += 1; cursor.setMonth(cursor.getMonth()+1);
    }
  }
  const statutoryAnnual = annualLeaveByMOM(serviceYearsByAnniversary(emp.joinDate, new Date(year, 11, 31)));
  const proratedAnnualByMOM = Math.round(((completedMonths / 12) * statutoryAnnual) * 2) / 2; // 0.5 天粒度

  return {
    entitlement: ent,
    used,
    remaining: rem,
    mom: { completedMonths, statutoryAnnual, proratedAnnualByMOM },
    policy: {
      carryForwardEligible: carryEligible,
      carryUsedInQ1,
      carryExpireDate: `${year}-03-31`,
    }
  };
}

// ================= Types =================
const LEAVE_TYPES = [
  { key: "annual", name: "Annual Leave", limited: true, base: 7 },
  { key: "birthday", name: "Birthday Leave", limited: true, base: 1 },
  { key: "compassionate", name: "Compassionate Leave", limited: false, base: 0 },
  { key: "hospitalisation", name: "Hospitalisation Leave", limited: true, base: 60 },
  { key: "medical", name: "Medical Leave", limited: true, base: 14 },
  { key: "unpaid", name: "Unpaid Leave", limited: false, base: 0 },
] as const;

type LeaveKey = typeof LEAVE_TYPES[number]["key"];

type Employee = {
  id: string;
  name: string;
  joinDate: string; // YYYY-MM-DD
  birthday?: string;
  notes?: string;
};

type LeaveLog = {
  id: string;
  employeeId: string;
  type: LeaveKey;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  includeWeekends: boolean;
  daysCount: number;
  note?: string;
  createdAt: string; // ISO
};

type Store = { employees: Employee[]; logs: LeaveLog[] };

// ================= DateInput (custom) =================
function DateInput({ label, value, onChange, minYear = 1900, maxYear = 2100 }:{ label:string; value:string; onChange:(v:string)=>void; minYear?:number; maxYear?:number }){
  const [open, setOpen] = useState(false);
  const initDate = parseYMD(safeYMD(value));
  const [view, setView] = useState({ y: initDate.getFullYear(), m: initDate.getMonth() });

  const clampYear = (y:number)=> Math.max(minYear, Math.min(maxYear, y));
  useEffect(()=>{ // 如果外部 value 改变，适当同步视图
    if (isValidYMD(value)) {
      const d = parseYMD(value);
      setView({ y: clampYear(d.getFullYear()), m: d.getMonth() });
    }
  }, [value]);

  const daysInMonth = new Date(view.y, view.m+1, 0).getDate();
  const firstDow = new Date(view.y, view.m, 1).getDay();
  const cells:(number|null)[] = []; for(let i=0;i<firstDow+daysInMonth;i++) cells.push(i<firstDow? null : i-firstDow+1);

  const pick = (day:number)=>{
    const mm = String(view.m+1).padStart(2,'0');
    const dd = String(day).padStart(2,'0');
    onChange(`${view.y}-${mm}-${dd}`);
    setOpen(false);
  };

  const years = Array.from({length: maxYear - minYear + 1}, (_,i)=> minYear + i);

  return (
    <div className="relative">
      <Label>{label}</Label>
      <div className="flex gap-2 items-center">
        <Input type="text" value={value} onChange={(e)=>onChange(e.target.value)} placeholder="YYYY-MM-DD" className="w-40"/>
        <Button type="button" variant="outline" size="icon" onClick={()=> setOpen(o=>!o)}><CalendarDays className="w-4 h-4"/></Button>
      </div>
      {open && (
        <div className="absolute z-50 mt-2 w-80 bg-white border rounded-xl shadow p-2">
          <div className="flex items-center justify-between mb-2 gap-2">
            <select className="border rounded p-1 text-sm" value={view.y} onChange={(e)=> setView(v=>({...v,y:clampYear(parseInt(e.target.value))}))}>
              {years.map(y=> <option key={y} value={y}>{y}年</option>)}
            </select>
            <select className="border rounded p-1 text-sm" value={view.m} onChange={(e)=> setView(v=>({...v,m:parseInt(e.target.value)}))}>
              {Array.from({length:12}).map((_,i)=> <option key={i} value={i}>{i+1}月</option>)}
            </select>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={()=>{ const d = new Date(); setView({ y: clampYear(d.getFullYear()), m: d.getMonth() }); onChange(fmt(d)); setOpen(false); }}>今天</Button>
              <Button size="sm" variant="ghost" onClick={()=>{ onChange(""); setOpen(false); }}>清空</Button>
            </div>
          </div>
          <div className="grid grid-cols-7 text-center text-xs text-gray-500 mb-1">{["日","一","二","三","四","五","六"].map(d=> <div key={d}>{d}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((d,i)=> (
              <button key={i} className={`h-8 text-xs rounded hover:bg-gray-100 ${d? '':'invisible'}`} onClick={()=> d && pick(d)}>{d||''}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ================= Local Storage =================
const STORAGE_KEY = "leave-tracker-store-v5";
function loadStore(): Store {
  try { const raw = localStorage.getItem(STORAGE_KEY); if (!raw) return { employees: [], logs: [] }; const parsed = JSON.parse(raw); return { employees: parsed.employees || [], logs: parsed.logs || [] }; } catch { return { employees: [], logs: [] }; }
}
function saveStore(s: Store) { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); }

// ================= UI =================
function HeaderBar({ onExport, onImport }: { onExport: () => void; onImport: (file: File) => void }) {
  const fileInputId = "import-json-input";
  return (
    <div className="flex items-center justify-between mb-4">
      <h1 className="text-2xl font-bold">员工请假管理与统计</h1>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onExport}><Download className="w-4 h-4 mr-2"/>导出 JSON</Button>
        <div>
          <input id={fileInputId} type="file" accept="application/json" className="hidden" onChange={(e)=>{ const f = e.target.files?.[0]; if (f) onImport(f); }} />
          <Button variant="secondary" onClick={()=>document.getElementById(fileInputId)?.click()}>
            <Upload className="w-4 h-4 mr-2"/>导入 JSON
          </Button>
        </div>
      </div>
    </div>
  );
}

function AddEmployee({ onAdd }: { onAdd: (e: Employee) => void }) {
  const [name, setName] = useState("");
  const [joinDate, setJoinDate] = useState<string>(""); // 允许空串
  const [birthday, setBirthday] = useState<string>("");
  const [notes, setNotes] = useState("");
  return (
    <Card className="shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg">新增员工</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3">
        <div>
          <Label>姓名</Label>
          <Input value={name} onChange={(e)=>setName(e.target.value)} placeholder="例如：张三"/>
        </div>
        <div>
          <DateInput label="入职日期" value={joinDate} onChange={setJoinDate} minYear={1900} maxYear={2100} />
        </div>
        <div>
          <DateInput label="生日（可选）" value={birthday} onChange={setBirthday} minYear={1900} maxYear={2100} />
        </div>
        <div className="col-span-2">
          <Label>备注</Label>
          <Textarea value={notes} onChange={(e)=>setNotes(e.target.value)} placeholder="可记录岗位、团队等"/>
        </div>
        <div className="col-span-2 flex justify-end">
          <Button onClick={()=>{
            if(!name || !isValidYMD(joinDate)){
              alert("请填写姓名与正确的入职日期（YYYY-MM-DD）");
              return;
            }
            onAdd({ id: uuidv4(), name, joinDate, birthday: isValidYMD(birthday)? birthday: undefined, notes: notes || undefined });
            setName(""); setJoinDate(""); setBirthday(""); setNotes("");
          }}>
            <Plus className="w-4 h-4 mr-2"/>添加
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function EmployeeList({ employees, activeId, onSelect, onRemove }: { employees: Employee[]; activeId?: string; onSelect: (id: string)=>void; onRemove:(id:string)=>void }){
  return (
    <Card className="shadow-sm h-full">
      <CardHeader>
        <CardTitle className="text-lg">员工列表</CardTitle>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[420px] pr-2">
          <ul className="space-y-2">
            {employees.map(emp => (
              <li key={emp.id} className={`flex items-center justify-between p-2 rounded-xl border ${activeId===emp.id? 'bg-gray-50 border-gray-300':'border-transparent hover:bg-gray-50'}`}>
                <button className="text-left" onClick={()=>onSelect(emp.id)}>
                  <div className="font-medium">{emp.name}</div>
                  <div className="text-xs text-gray-500">入职：{emp.joinDate}{emp.notes? ` · ${emp.notes}`:''}</div>
                </button>
                <Button variant="ghost" onClick={()=>onRemove(emp.id)}><Trash2 className="w-4 h-4"/></Button>
              </li>
            ))}
            {employees.length===0 && <div className="text-sm text-gray-500">暂无员工，请先添加。</div>}
          </ul>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}

function MonthCalendar({ year, month, marks }:{ year:number; month:number; marks: { [date:string]: { type: LeaveKey; label: string }[] } }){
  const first = new Date(year, month, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(year, month+1, 0).getDate();
  const cells: (number|null)[] = [];
  for(let i=0;i<(startDow+daysInMonth);i++) cells.push(i<startDow? null : i-startDow+1);
  const typeBadge = (t: LeaveKey) => ({ annual: "AL", birthday:"BL", compassionate:"CL", hospitalisation:"HL", medical:"ML", unpaid:"UL" }[t]);
  return (
    <div className="border rounded-2xl p-3">
      <div className="grid grid-cols-7 text-center text-xs text-gray-500 mb-2">{["日","一","二","三","四","五","六"].map(d => <div key={d}>{d}</div>)}</div>
      <div className="grid grid-cols-7 gap-2">
        {cells.map((day, idx)=> (
          <div key={idx} className={`h-20 rounded-xl border p-1 ${day? 'bg-white':'bg-gray-50'}`}>
            {day && (
              <div className="flex flex-col h-full">
                <div className="text-xs text-gray-600">{day}</div>
                <div className="mt-1 space-y-1 overflow-auto">
                  {(marks[`${year}-${String(month+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`]||[]).map((m,i)=> (
                    <div key={i} className="text-[10px] rounded px-1 py-0.5 border w-fit">{typeBadge(m.type)} · {m.label}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function LeaveRecorder({ employees, onRecord }:{ employees: Employee[]; onRecord:(log:LeaveLog)=>void }){
  const [employeeId, setEmployeeId] = useState<string>(employees[0]?.id || "");
  const [type, setType] = useState<LeaveKey>("annual");
  const [start, setStart] = useState<string>(today());
  const [end, setEnd] = useState<string>(today());
  const [includeWeekends, setIncludeWeekends] = useState(false);
  const [note, setNote] = useState("");

  useEffect(()=>{ if (employees.length && !employeeId) setEmployeeId(employees[0].id); },[employees]);

  const days = useMemo(()=> diffBusinessDays(start, end, includeWeekends), [start,end,includeWeekends]);

  // MOM 资格与提示
  const eligMsg = useMemo(()=>{
    const emp = employees.find(e=>e.id===employeeId);
    if(!emp) return "";
    const startDate = parseYMD(emp.joinDate);
    const asOf = parseYMD(start);
    let months = 0; const cur = new Date(startDate);
    while(true){ const next = new Date(cur.getFullYear(), cur.getMonth()+1, cur.getDate()); if (next <= asOf) { months += 1; cur.setMonth(cur.getMonth()+1); } else break; }
    if (type === 'medical' || type === 'hospitalisation'){
      if (months < 3) return `按 MOM：入职未满3个月无带薪病/住院假资格（当前完成${months}个月）`;
      if (months < 6) return `按 MOM：新雇员3–6个月病/住院假按阶梯额度；住院(60天)包含门诊(14天)`;
      return `按 MOM：病假14天，住院60天（住院额度包含门诊）`;
    }
    if (type === 'annual'){
      if (months < 3) return `按 MOM：入职未满3个月不可申请带薪年假（当前完成${months}个月）`;
      return `提示：年假可按“已完成整月/12”进行比例折算（法定最低线 7~14 天随工龄递增）`;
    }
    if (type === 'compassionate' || type === 'unpaid') return `提示：该假期为公司政策项，MOM 无强制额度`;
    if (type === 'birthday') return `提示：生日假为公司福利项，非法定`;
    return "";
  },[employees, employeeId, start, type]);

  return (
    <Card className="shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg">记录请假</CardTitle>
      </CardHeader>
      {/* 关键：开始/结束日期改为两行 */}
      <CardContent className="grid grid-cols-6 gap-x-3 gap-y-4 items-end">
        <div className="col-span-2">
          <Label>员工</Label>
          <Select value={employeeId} onValueChange={setEmployeeId}>
            <SelectTrigger><SelectValue placeholder="选择员工"/></SelectTrigger>
            <SelectContent>
              {employees.map(e=> <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="col-span-2">
          <Label>类型</Label>
          <Select value={type} onValueChange={(v)=>setType(v as LeaveKey)}>
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              {LEAVE_TYPES.map(t=> <SelectItem key={t.key} value={t.key}>{t.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="col-span-2">
          <Label>是否包含周末</Label>
          <Select value={includeWeekends?"yes":"no"} onValueChange={(v)=>setIncludeWeekends(v==="yes")}>
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="no">否（仅工作日计数）</SelectItem>
              <SelectItem value="yes">是（周六日也计数）</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* 两行日期选择 */}
        <div className="col-span-6">
          <DateInput label="开始日期" value={start} onChange={setStart} />
        </div>
        <div className="col-span-6">
          <DateInput label="结束日期" value={end} onChange={setEnd} />
        </div>

        <div className="col-span-6">
          <Label>备注</Label>
          <Textarea value={note} onChange={(e)=>setNote(e.target.value)} placeholder="例如：看病；家事；生日等"/>
        </div>
        <div className="col-span-6 flex items-center justify-between">
          <div className="text-sm text-gray-600">本次计入天数：<span className="font-semibold">{days}</span>{eligMsg? <span className="ml-2 text-gray-500">（{eligMsg}）</span>: null}</div>
          <Button onClick={()=>{
            if(!employeeId) return alert("请选择员工");
            if(!isValidYMD(start) || !isValidYMD(end)) return alert("请填写正确的起止日期（YYYY-MM-DD）");
            if(days<=0) return alert("请检查起止日期");
            const log: LeaveLog = { id: uuidv4(), employeeId, type, startDate:start, endDate:end, includeWeekends, daysCount: days, note: note || undefined, createdAt: new Date().toISOString() };
            onRecord(log); setNote("");
          }}>
            <Plus className="w-4 h-4 mr-2"/>添加记录
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function EmployeeDetail({ emp, logs, year, onDeleteLog }:{ emp: Employee; logs: LeaveLog[]; year: number; onDeleteLog:(id:string)=>void }){
  const { entitlement, used, remaining, mom, policy } = useMemo(()=>remainingForYear(emp, logs, year), [emp, logs, year]);
  const currentMonth = new Date().getMonth();
  const [month, setMonth] = useState<number>(currentMonth);

  const yearMarks: { [date:string]: {type:LeaveKey; label:string}[] } = {};
  logs.forEach(l=>{ const s = parseYMD(l.startDate); const e = parseYMD(l.endDate); const c = new Date(s); while(c <= e){ const k = fmt(c); if(!yearMarks[k]) yearMarks[k] = []; yearMarks[k].push({ type: l.type, label: LEAVE_TYPES.find(t=>t.key===l.type)?.name || l.type }); c.setDate(c.getDate()+1); } });
  const monthMarks = Object.fromEntries(Object.entries(yearMarks).filter(([d])=>{ const dt = parseYMD(d); return dt.getFullYear()===year && dt.getMonth()===month; }));

  const carryEligible = Math.max(0, policy?.carryForwardEligible || 0);
  const carryUsedInQ1 = Math.max(0, policy?.carryUsedInQ1 || 0);
  const carryRemain   = Math.max(0, carryEligible - carryUsedInQ1);

  return (
    <div className="space-y-4">
      <Card className="shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg">{emp.name} · {year} 年度专属统计表</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-600"><th className="py-2">类型</th><th>年度额度</th><th>已用</th><th>剩余</th></tr>
              </thead>
              <tbody>
                {LEAVE_TYPES.map(t=> (
                  <tr key={t.key} className="border-t">
                    <td className="py-2">{t.name}</td>
                    <td>{entitlement[t.key]===Infinity? '无限制' : entitlement[t.key]}</td>
                    <td>{used[t.key]}</td>
                    <td>{remaining[t.key]===Infinity? '—' : remaining[t.key]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 年假结转提示 */}
          {carryEligible > 0 && (
            <div className="mt-3 text-xs rounded-xl border bg-gray-50 px-3 py-2 text-gray-700">
              <div className="font-medium mb-0.5">⚠️ 年假结转规则</div>
              <div>
                上年度可结转 <b>{carryEligible}</b> 天；本年度 Q1（1–3 月）已使用 <b>{carryUsedInQ1}</b> 天；
                仍可在 Q1 内使用 <b>{carryRemain}</b> 天，逾期作废日期：<b>{policy?.carryExpireDate}</b>。
              </div>
              <div className="mt-1 text-[11px] text-gray-500">
                说明：结转仅在 Q1 内实际使用的部分会回补当年余额；未使用的结转不会计入当年余额，并在截止日后失效。
              </div>
            </div>
          )}

          <div className="mt-3 text-xs text-gray-600">
            <div>⚖️ MOM 参考：本年已完成整月数 {mom.completedMonths} ，年假法定最低线 {mom.statutoryAnnual} 天；按比例折算参考值 {mom.proratedAnnualByMOM} 天（仅用于提示，实际额度以公司政策/上表为准）。</div>
            <div>🩺 病假/住院合规：门诊 14 天 / 住院 60 天（住院额度包含门诊）；入职未满 3 个月无带薪病/住院假；3–6 个月按阶梯额度。</div>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="calendar" className="w-full">
        <TabsList>
          <TabsTrigger value="calendar"><CalendarDays className="w-4 h-4 mr-2"/>月历</TabsTrigger>
          <TabsTrigger value="logs">记录明细</TabsTrigger>
        </TabsList>
        <TabsContent value="calendar" className="mt-3">
          <div className="flex items-center justify-between mb-2">
            <div className="text-sm text-gray-600">{year}年 {month+1}月</div>
            <div className="flex gap-2">
              <Button variant="outline" size="icon" onClick={()=> setMonth(m=> (m+11)%12)}><ChevronLeft className="w-4 h-4"/></Button>
              <Button variant="outline" size="icon" onClick={()=> setMonth(m=> (m+1)%12)}><ChevronRight className="w-4 h-4"/></Button>
            </div>
          </div>
          <MonthCalendar year={year} month={month} marks={monthMarks} />
        </TabsContent>
        <TabsContent value="logs" className="mt-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-600"><th className="py-2">类型</th><th>开始</th><th>结束</th><th>计入天数</th><th>含周末</th><th>备注</th><th></th></tr>
              </thead>
              <tbody>
                {logs
                  .filter(l=> { const y1 = parseYMD(l.startDate).getFullYear(); const y2 = parseYMD(l.endDate).getFullYear(); return y1===year || y2===year; })
                  .sort((a,b)=> a.startDate.localeCompare(b.startDate))
                  .map(l=> (
                  <tr key={l.id} className="border-t">
                    <td className="py-2">{LEAVE_TYPES.find(t=>t.key===l.type)?.name}</td>
                    <td>{l.startDate}</td>
                    <td>{l.endDate}</td>
                    <td>{l.daysCount}</td>
                    <td>{l.includeWeekends? "是":"否"}</td>
                    <td className="max-w-[200px] truncate" title={l.note}>{l.note}</td>
                    <td className="text-right">
                      <Button size="icon" variant="ghost" onClick={()=>onDeleteLog(l.id)}><Trash2 className="w-4 h-4"/></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ================= Dev Tests =================
function DevTests(){
  const cases: { name:string; ok:boolean; details?:string }[] = [];
  const push = (name:string, ok:boolean, details?:string)=> cases.push({ name, ok, details });
  push("valid YMD 2024-02-29", isValidYMD("2024-02-29"));
  push("invalid YMD 2023-02-29", !isValidYMD("2023-02-29"));
  push("service years 2020-03-01 as of 2025-12-31 = 5", serviceYearsByAnniversary("2020-03-01", new Date(2025,11,31))===5);
  push("annualLeaveByMOM(0)=7", annualLeaveByMOM(0)===7);
  push("annualLeaveByMOM(7)=14", annualLeaveByMOM(7)===14);
  push("workdays Mon-Fri = 5", diffBusinessDays("2024-06-03","2024-06-07", false)===5, "期望 5 天工作日");
  return (
    <Card className="shadow-sm mt-4">
      <CardHeader><CardTitle className="text-base">内置自检</CardTitle></CardHeader>
      <CardContent>
        <ul className="text-sm space-y-1">
          {cases.map((c,i)=> (<li key={i}>{c.ok? "✅":"❌"} {c.name}{c.details? `：${c.details}`: ""}</li>))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ================= Main App =================
export default function LeaveTrackerApp(){
  const [store, setStore] = useState<Store>(()=> loadStore());
  const [activeEmpId, setActiveEmpId] = useState<string|undefined>(store.employees[0]?.id);
  const [year, setYear] = useState<number>(new Date().getFullYear());

  useEffect(()=>{ saveStore(store); }, [store]);
  useEffect(()=>{ if (store.employees.length && !activeEmpId) setActiveEmpId(store.employees[0].id); }, [store.employees]);

  const activeEmp = store.employees.find(e=> e.id===activeEmpId);
  const empLogs = store.logs.filter(l=> l.employeeId===activeEmpId);

  const addEmployee = (e: Employee)=> setStore(s=> ({...s, employees:[e, ...s.employees]}));
  const removeEmployee = (id: string)=> setStore(s=> ({...s, employees: s.employees.filter(e=> e.id!==id), logs: s.logs.filter(l=> l.employeeId!==id)}));
  const recordLeave = (log: LeaveLog)=> {
    const emp = store.employees.find(e=> e.id===log.employeeId); if (!emp) return;
    const yearOfLog = parseYMD(log.startDate).getFullYear();
    const relLogs = store.logs.filter(l=> l.employeeId===emp.id);
    const { remaining } = remainingForYear(emp, relLogs, yearOfLog);
    const limit = remaining[log.type];
    if (limit !== Infinity && log.daysCount > (limit as number)) {
      const name = LEAVE_TYPES.find(t=>t.key===log.type)?.name;
      const msg = `${emp.name} 在 ${yearOfLog} 年的 ${name} 余额为 ${limit} 天，本次申请 ${log.daysCount} 天，已超过余额。仍然保存记录吗？`;
      if (!confirm(msg)) return;
    }
    setStore(s=> ({...s, logs:[log, ...s.logs]}));
  };
  const deleteLog = (id: string)=> setStore(s=> ({...s, logs: s.logs.filter(l=> l.id!==id)}));

  const handleExport = ()=>{
    const blob = new Blob([JSON.stringify(store, null, 2)], { type: "application/json"});
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = `leave-tracker-${Date.now()}.json`; a.click(); URL.revokeObjectURL(url);
  };
  const handleImport = async (file: File)=>{
    const txt = await file.text();
    try{ const parsed = JSON.parse(txt); if(!parsed || !parsed.employees || !parsed.logs) throw new Error("格式错误"); setStore(parsed); alert("导入成功"); }
    catch(e){ alert("导入失败：" + (e as Error).message); }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-4">
      <HeaderBar onExport={handleExport} onImport={handleImport} />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-4 space-y-4">
          <AddEmployee onAdd={addEmployee} />
          <LeaveRecorder employees={store.employees} onRecord={recordLeave} />
          <DevTests />
        </div>

        <div className="col-span-8 space-y-4">
          <Card className="shadow-sm">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg">员工与年度</CardTitle>
                <div className="flex items-center gap-2">
                  <Label>年度</Label>
                  <Input className="w-28" type="number" value={year} onChange={(e)=>setYear(parseInt(e.target.value||String(new Date().getFullYear())))} />
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3">
              <EmployeeList employees={store.employees} activeId={activeEmpId} onSelect={setActiveEmpId} onRemove={removeEmployee} />
              <Card className="shadow-sm">
                <CardHeader>
                  <CardTitle className="text-lg">使用说明</CardTitle>
                </CardHeader>
                <CardContent>
                  <ol className="list-decimal pl-4 text-sm space-y-2 text-gray-700">
                    <li>新增员工：姓名 + 入职日期（工龄按入职纪念日递增）。</li>
                    <li>记录请假：选择员工、类型、日期区间、是否包含周末、备注。</li>
                    <li>点击员工姓名查看专属统计表、月历与记录明细。</li>
                    <li>限额类（年假/生日/住院/病假）自动扣减，丧假/无薪仅记录不扣减。</li>
                    <li>界面显示 MOM 合规提示（年假 3 个月规则、病/住院阶梯、住院包含门诊）。</li>
                    <li>支持导入/导出 JSON 进行备份迁移。</li>
                  </ol>
                </CardContent>
              </Card>
            </CardContent>
          </Card>

          {activeEmp ? (
            <EmployeeDetail emp={activeEmp} logs={empLogs} year={year} onDeleteLog={deleteLog} />
          ) : (
            <Card className="shadow-sm">
              <CardHeader><CardTitle className="text-lg">请选择员工查看详情</CardTitle></CardHeader>
              <CardContent className="text-sm text-gray-600">在左侧列表中点击某位员工。</CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
