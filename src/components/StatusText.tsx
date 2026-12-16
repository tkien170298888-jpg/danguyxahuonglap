import { AlertCircle, CheckCircle2, Clock, PauseCircle, PlayCircle } from 'lucide-react';
import { DerivedTaskStatus } from '../types/domain';
import { getStatusLabel } from '../utils/taskLogic';

interface StatusTextProps {
  status: DerivedTaskStatus;
  compact?: boolean;
}

export function StatusText({ status, compact = false }: StatusTextProps) {
  const label = getStatusLabel(status);

  if (status === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#F5C2C2] text-[12.5px] font-bold text-[#991B1B] whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  if (status === 'due_soon') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#F6D28B] text-[12.5px] font-bold text-[#92400E] whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{compact ? 'Sắp đến hạn' : label}</span>
      </span>
    );
  }

  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F0FDF4] border border-[#B8E9C8] text-[12.5px] font-bold text-[#166534] whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  if (status === 'paused') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] text-[12.5px] font-semibold text-[#334155] whitespace-nowrap">
        <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] text-[12.5px] font-bold text-[#1E40AF] whitespace-nowrap">
      <PlayCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
