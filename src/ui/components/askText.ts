/**
 * Ask for one line of text. Electron has no window.prompt() (it does nothing), so this is a native
 * modal <dialog>: Enter accepts, Esc or Cancel gives null, focus returns to where it was.
 */
export function askText(title: string, initial = '', maxLength = 120): Promise<string | null> {
  return new Promise((res) => {
    const d = document.createElement('dialog');
    d.className = 'ask';
    const form = document.createElement('form');
    form.method = 'dialog';
    const label = document.createElement('label');
    label.textContent = title;
    const input = document.createElement('input');
    input.value = initial;
    input.maxLength = maxLength;
    label.append(input);
    const row = document.createElement('div');
    row.className = 'row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.onclick = () => d.close('');
    const ok = document.createElement('button');
    ok.className = 'on';
    ok.value = 'ok';
    ok.textContent = 'OK';
    row.append(cancel, ok);
    form.append(label, row);
    d.append(form);
    d.addEventListener('keydown', (e) => e.stopPropagation()); // no application shortcuts while typing
    d.onclose = () => {
      const text = input.value.trim();
      d.remove();
      res(d.returnValue === 'ok' && text ? text : null);
    };
    document.body.append(d);
    d.showModal();
    input.select();
  });
}
