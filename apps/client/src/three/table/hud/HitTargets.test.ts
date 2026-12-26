import { describe, expect, test, vi } from 'vitest';
import { applyRect } from './HitTargets';

vi.mock('../../../ui/tutorial/TargetRegistry', () => ({
  TutorialTarget: () => null,
}));

function makeTrackedElement() {
  const writes: string[] = [];
  const state = {
    display: 'none',
    transform: '',
    width: '',
    height: '',
  };
  const style = {
    get display() {
      return state.display;
    },
    set display(v: string) {
      writes.push(`display:${v}`);
      state.display = v;
    },
    get transform() {
      return state.transform;
    },
    set transform(v: string) {
      writes.push(`transform:${v}`);
      state.transform = v;
    },
    get width() {
      return state.width;
    },
    set width(v: string) {
      writes.push(`width:${v}`);
      state.width = v;
    },
    get height() {
      return state.height;
    },
    set height(v: string) {
      writes.push(`height:${v}`);
      state.height = v;
    },
  };
  return {
    el: { style } as unknown as HTMLElement,
    writes,
    state,
  };
}

describe('HitTargets applyRect', () => {
  test('skips all style writes when the projected rect is unchanged', () => {
    const { el, writes } = makeTrackedElement();

    const first = applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    expect(first).toEqual({ left: 100, top: 200, width: 50, height: 70 });
    expect(writes).toEqual([
      'display:block',
      'transform:translate(100.0px, 200.0px)',
      'width:50.0px',
      'height:70.0px',
    ]);

    writes.length = 0;
    // Identical rect (and sub-0.05 px jitter that rounds to the same 0.1 px) writes nothing.
    applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    applyRect(el, { left: 100.02, top: 199.98, width: 50.01, height: 70.02 }, 44, 44);
    expect(writes).toEqual([]);
  });

  test('writes only transform when position changes with identical dimensions', () => {
    const { el, writes } = makeTrackedElement();

    applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    writes.length = 0;

    applyRect(el, { left: 100, top: 192, width: 50, height: 70 }, 44, 44);
    expect(writes).toEqual(['transform:translate(100.0px, 192.0px)']);
  });

  test('skips repeated display:none writes when already hidden', () => {
    const { el, writes } = makeTrackedElement();

    // Initially display: 'none' -> hiding skips write.
    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual([]);

    applyRect(el, { left: 10, top: 20, width: 48, height: 64 }, 44, 44);
    writes.length = 0;

    // Visible -> hidden writes display:none once, then skips subsequent hides.
    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual(['display:none']);
    writes.length = 0;

    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual([]);
  });
});
