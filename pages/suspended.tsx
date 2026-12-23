import { IconLock } from '@tabler/icons-react';
import Link from 'next/link';

export default function Suspended() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-50 px-4 text-center dark:bg-zinc-950">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/10">
        <IconLock className="h-8 w-8 text-red-500" />
      </div>
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">You are suspended</h1>
      <p className="max-w-md text-sm text-zinc-500 dark:text-zinc-400">
        Your access to this workspace is temporarily suspended. It will be restored automatically
        once the suspension period ends. Contact the Staffing Department if you believe this is a
        mistake.
      </p>
      <Link
        href="/"
        className="mt-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
      >
        Back to home
      </Link>
    </div>
  );
}