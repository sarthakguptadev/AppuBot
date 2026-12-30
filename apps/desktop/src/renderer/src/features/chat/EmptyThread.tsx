// A chat with nothing in it whose bot can't start: the card that says why and fixes it (StartProblem.tsx), or that the
// chat couldn't be opened. Any other empty chat has no page of its own: its bot writes the first message, and until it
// lands the transcript shows it at work where that message will be (Transcript.tsx `opening`), never the bot's face alone.
import type { ReactNode } from 'react';

export function EmptyThread({ children }: { children: ReactNode }) {
  return (
    <div className="chat-landing relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 pb-8">
      <div className="chat-column flex animate-[message-enter_240ms_var(--ease-out-quint)_both] flex-col items-center text-start">{children}</div>
    </div>
  );
}
