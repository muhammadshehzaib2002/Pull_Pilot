import Link from 'next/link';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function WorkspaceHeader({ title, children, action }: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return <>
    <div className="workspace-breadcrumb">
      <span>Workspace</span><ChevronRight size={12} aria-hidden="true" /><span>{title}</span>
      <Link href="/local-review">Review locally <ArrowUpRight size={13} aria-hidden="true" /></Link>
    </div>
    <header className="workspace-header">
      <div>
        <h1 className="page-title">{title}</h1>
        <div className="page-header-subtitle">{children}</div>
      </div>
      {action}
    </header>
  </>;
}
