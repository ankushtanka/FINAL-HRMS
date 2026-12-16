import { useEffect, useState } from 'react';

type Manager = { employeeId: string; name: string };

export function ReportingManagerSelect({ employeeId, value, onChange }: {
  employeeId?: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [options, setOptions] = useState<Manager[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ managerOptions: '1' });
    if (employeeId) params.set('forEmployee', employeeId);
    fetch('/api/v1/employees?' + params, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { data } = await response.json();
        setOptions(data);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [employeeId]);

  return <label className="block font-bold text-slate-900">Reporting Manager
    <select value={value} disabled={!options} onChange={event => onChange(event.target.value)}
      className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 font-medium">
      <option value="">{failed ? 'Unable to load managers' : !options ? 'Loading managers...' : 'Unassigned'}</option>
      {value && !options?.some(m => m.employeeId === value) && <option value={value}>{value} (current)</option>}
      {options?.map(m => <option key={m.employeeId} value={m.employeeId}>{m.name} ({m.employeeId})</option>)}
    </select>
    {options?.length === 0 && <span className="text-xs font-normal">No other active managers available.</span>}
  </label>;
}
