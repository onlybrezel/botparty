import { afterEach, expect, it, vi } from 'vitest';
import { ArenaControls } from './controls';

afterEach(() => vi.restoreAllMocks());

it('lets go of keys and touch as soon as the page is hidden', () => {
  const controls = new ArenaControls();
  controls.enabled = true;
  controls.onHidden = vi.fn();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  Object.assign(controls.touch, { x: 1, boost: true });
  expect(controls.read()).toMatchObject({ throttle: 1, steer: 1, boost: true });

  document.dispatchEvent(new Event('visibilitychange'));
  expect(controls.onHidden).not.toHaveBeenCalled();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(controls.onHidden).toHaveBeenCalledTimes(1);
  expect(controls.read()).toEqual({ throttle: 0, steer: 0, jump: false, boost: false, use: false });
  controls.dispose();
});
