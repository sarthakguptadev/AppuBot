/**
 * The confirm dialog's action (ModalHost.tsx): done, and the dialog closes; or it failed, and the dialog stays open
 * with the reason under its text, to try again or cancel.
 */
export async function runConfirm(action: () => void | Promise<void>, fallback: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await action();
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
    return { ok: false, error: message.trim() || fallback };
  }
}
