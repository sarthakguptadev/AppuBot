import { Badge } from './Badge';
import { cn } from './cn';

/**
 * A bot's title on the team ("Team lead", `Bot.title`): the app's neutral badge, a step smaller, beside its name in
 * the roster and the chat's header and under it on a pinned tile. Beside a long name it keeps its width and the name
 * gives way, so it never shrinks to one letter; a title over 8rem is cut short with an ellipsis.
 */
export function TitleTag({ title, className }: { title: string | undefined; className?: string }) {
  if (!title) return null;
  return (
    <Badge className={cn('h-[18px] min-w-0 max-w-[8rem] shrink-0 px-1.5 text-tiny font-medium', className)}>
      <span dir="auto" className="min-w-0 truncate">{title}</span>
    </Badge>
  );
}
