import { defaultStudioSettings } from '../view/studio.ts';
import type { StudioSettings } from '../view/studio.ts';

export function createStudioDialog(onOpenChange: (open: boolean) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#studio-dialog')!;
  const form = dialog.querySelector('form')!;
  const title = dialog.querySelector('#studio-dialog-title')!;
  const exposureLabel = form.querySelector<HTMLOutputElement>('#studio-exposure')!;
  const showStudio = form.querySelector<HTMLButtonElement>('#studio-show')!;
  const input = (key: keyof StudioSettings) => form.elements.namedItem(key) as HTMLInputElement;
  const select = (key: 'backdrop' | 'ground') => form.elements.namedItem(key) as HTMLSelectElement;
  const checkboxes = ['occlusion', 'shadows', 'guides'] as const;
  const colors = ['modelColor', 'backdropColor'] as const;
  let change: ((settings: StudioSettings) => void) | undefined;
  let show: (() => void) | undefined;

  function load(settings: Readonly<StudioSettings>) {
    for (const key of checkboxes) input(key).checked = settings[key];
    for (const key of colors) input(key).value = settings[key];
    input('exposure').value = String(settings.exposure);
    select('backdrop').value = settings.backdrop;
    select('ground').value = settings.ground;
    refresh();
  }

  function refresh() {
    exposureLabel.value = `${input('exposure').valueAsNumber.toFixed(2)}×`;
    select('ground').disabled = select('backdrop').value === 'none';
  }

  function apply() {
    refresh();
    change?.({
      occlusion: input('occlusion').checked,
      shadows: input('shadows').checked,
      guides: input('guides').checked,
      modelColor: input('modelColor').value,
      backdropColor: input('backdropColor').value,
      exposure: input('exposure').valueAsNumber,
      backdrop: select('backdrop').value as StudioSettings['backdrop'],
      ground: select('ground').value as StudioSettings['ground'],
    });
  }

  form.addEventListener('input', apply);
  form.querySelector('#studio-reset')!.addEventListener('click', () => { load(defaultStudioSettings); apply(); });
  form.addEventListener('submit', event => {
    if (event.submitter === showStudio) show?.();
  });
  dialog.addEventListener('close', () => {
    change = show = undefined;
    onOpenChange(false);
  });

  return {
    get open() { return dialog.open; },
    openFor(name: string, settings: Readonly<StudioSettings>, onChange: (settings: StudioSettings) => void, onShow?: () => void) {
      if (dialog.open) return;
      title.textContent = `${name} display settings`;
      change = onChange;
      show = onShow;
      showStudio.hidden = !onShow;
      load(settings);
      dialog.showModal();
      onOpenChange(true);
    },
  };
}
