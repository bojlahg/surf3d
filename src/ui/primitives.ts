import type { Unit, Vec3 } from '../core/model.ts';
import type { PrimitivePlacement, PrimitiveShape } from '../core/primitives.ts';
import { workplaneAxis } from '../tools/plane-snap.ts';
import type { Workplane } from '../tools/plane-snap.ts';

export function createPrimitiveEditor(form: HTMLFormElement, redraw: () => void) {
  const select = form.elements.namedItem('shape') as HTMLSelectElement;
  const planeLabel = form.querySelector<HTMLOutputElement>('#primitive-plane')!;
  const error = form.querySelector<HTMLElement>('#primitive-error')!;
  const fields = [...form.querySelectorAll<HTMLLabelElement>('[data-primitive-shapes]')];
  const lengths = [...form.querySelectorAll<HTMLInputElement>('[data-length]')];
  const number = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).valueAsNumber;

  function report(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }

  function updateFields() {
    for (const field of fields) {
      field.hidden = !field.dataset.primitiveShapes!.split(' ').includes(select.value);
      field.querySelector('input')!.disabled = field.hidden;
    }
  }

  function shape(scale: number): PrimitiveShape {
    const kind = select.value as PrimitiveShape['kind'];
    switch (kind) {
      case 'circle': return { kind, radius: number('radius') / scale, segments: number('segments') };
      case 'ellipse': return { kind, width: number('width') / scale, height: number('height') / scale, segments: number('segments') };
      case 'rectangle': return { kind, width: number('width') / scale, height: number('height') / scale };
      case 'polygon': return { kind, radius: number('radius') / scale, sides: number('sides') };
      case 'star': return { kind, radius: number('radius') / scale, innerRatio: number('inner') / 100, points: number('points') };
    }
  }

  select.addEventListener('change', updateFields);
  for (const event of ['input', 'change']) form.addEventListener(event, () => { report(); redraw(); });
  updateFields();

  return {
    report,
    placement(plane: Workplane, scale: number, center?: Vec3): PrimitivePlacement {
      return {
        shape: shape(scale), center: center ?? [number('x') / scale, number('y') / scale, number('z') / scale],
        normalAxis: workplaneAxis[plane], angleDegrees: number('angle'),
      };
    },
    showPlane(plane: Workplane, unit: Unit) {
      const value = `${plane} · Dimensions in ${unit}`;
      if (planeLabel.value !== value) planeLabel.value = value;
    },
    rescale(from: number, to: number) {
      for (const input of lengths) {
        const converted = input.valueAsNumber / from * to;
        if (Number.isFinite(converted)) input.valueAsNumber = converted;
        else input.value = '';
      }
    },
  };
}
