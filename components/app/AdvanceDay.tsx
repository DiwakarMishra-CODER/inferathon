"use client";

import { formatDay } from "@/lib/shared/dates";
import { useActionState } from "react";
import { Button } from "@/components/ui/Button";

type AdvanceResult = { status: "idle" } | { status: "done"; day: string } | { status: "failed"; message: string };

/** The "next day" button. Works without JavaScript too. */
export function AdvanceDay({ action, disabled }: { action: (previous: AdvanceResult) => Promise<AdvanceResult>; disabled: boolean }) {
  const [result, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="space-y-3">
      <Button type="submit" disabled={disabled || pending} className="w-full sm:w-auto">
        {pending ? "Moving" : "Move to next day"}
      </Button>
      <div aria-live="polite">
        {result.status === "done" ? (
          <p role="status" className="flex items-start gap-2 rounded-tile bg-surface p-3 text-[15px] leading-6 text-ink">
            <span aria-hidden className="mt-2 inline-block size-2 shrink-0 rounded-full bg-green" />
            <span>Now at {formatDay(result.day)}.</span>
          </p>
        ) : result.status === "failed" ? (
          <p role="alert" className="flex items-start gap-2 rounded-tile bg-surface p-3 text-[15px] leading-6 text-ink">
            <span aria-hidden className="mt-2 inline-block size-2 shrink-0 rounded-full bg-red" />
            <span>{result.message}</span>
          </p>
        ) : null}
      </div>
    </form>
  );
}
