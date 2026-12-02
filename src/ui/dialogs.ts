interface DialogOptions {
  title: string;
  message?: string;
  accept: string;
  danger?: boolean;
}

interface TextOptions extends DialogOptions {
  label: string;
  value: string;
  validate: (value: string) => string | undefined;
}

export function createEditorDialogs(onOpenChange: (open: boolean) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#editor-dialog')!;
  const form = dialog.querySelector('form')!;
  const title = dialog.querySelector('#editor-dialog-title')!;
  const message = dialog.querySelector<HTMLElement>('#editor-dialog-message')!;
  const label = dialog.querySelector('#editor-dialog-label')!;
  const field = dialog.querySelector<HTMLLabelElement>('.editor-dialog-field')!;
  const input = dialog.querySelector<HTMLInputElement>('#editor-dialog-input')!;
  const error = dialog.querySelector<HTMLElement>('#editor-dialog-error')!;
  const accept = dialog.querySelector<HTMLButtonElement>('#editor-dialog-accept')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#editor-dialog-cancel')!;
  let text: TextOptions | undefined;
  let resolveDialog: ((result: string | null) => void) | undefined;

  function showError(issue?: string) {
    error.textContent = issue ?? '';
    error.hidden = !issue;
    if (issue) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function finish(result: string | null) {
    const resolve = resolveDialog;
    resolveDialog = undefined;
    dialog.close();
    onOpenChange(false);
    resolve?.(result);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const issue = text?.validate(input.value);
    if (issue) {
      showError(issue);
      input.focus();
    } else finish(input.value);
  });
  cancel.addEventListener('click', () => finish(null));
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finish(null);
  });
  input.addEventListener('input', () => showError());

  function ask(options: DialogOptions | TextOptions): Promise<string | null> {
    if (resolveDialog) return Promise.resolve(null);
    text = 'label' in options ? options : undefined;
    title.textContent = options.title;
    message.textContent = options.message ?? '';
    message.hidden = !options.message;
    accept.textContent = options.accept;
    accept.toggleAttribute('data-danger', !!options.danger);
    field.hidden = input.disabled = !text;
    label.textContent = text?.label ?? '';
    input.value = text?.value ?? '';
    showError();
    return new Promise(resolve => {
      resolveDialog = resolve;
      if (text) input.autofocus = true;
      else cancel.autofocus = true;
      dialog.showModal();
      onOpenChange(true);
      if (text) input.select();
      input.autofocus = cancel.autofocus = false;
    });
  }

  return {
    get open() { return dialog.open; },
    async confirm(options: DialogOptions) { return await ask(options) !== null; },
    askText(options: TextOptions) { return ask(options); },
  };
}
