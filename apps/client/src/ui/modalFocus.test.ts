import { beforeEach, describe, expect, it } from 'vitest';
import { enterDialog, focusPanel } from './modalFocus';

/** A page with a menu button, and an open menu with two rows. */
beforeEach(() => {
  document.body.innerHTML = `
    <button id="opener"></button>
    <div id="result" tabindex="-1"></div>
    <div id="menu" aria-modal="true">
      <div>Menu</div>
      <div id="close" tabindex="0"></div>
      <div id="row" tabindex="0"></div>
    </div>`;
});

const byId = (id: string) => document.getElementById(id)!;
const focusedId = () => document.activeElement?.id;

/** Another dialog, as a menu row opens it. */
function addDialog(): HTMLElement {
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  dialog.innerHTML = '<div id="close2" tabindex="0"></div>';
  document.body.append(dialog);
  return dialog;
}

describe('enterDialog', () => {
  it('isolates the active portal even when the older one finishes closing first', () => {
    const root = document.createElement('main');
    root.id = 'root';
    root.append(byId('opener'));
    document.body.prepend(root);
    byId('opener').focus();
    const menu = byId('menu');
    const leaveMenu = enterDialog(menu);
    expect(root.hasAttribute('inert')).toBe(true);
    expect(menu.hasAttribute('inert')).toBe(false);

    const settings = addDialog();
    const leaveSettings = enterDialog(settings);
    expect(menu.hasAttribute('inert')).toBe(true);
    expect(settings.hasAttribute('inert')).toBe(false);
    menu.remove();
    leaveMenu();
    expect(root.hasAttribute('inert')).toBe(true);
    settings.remove();
    leaveSettings();
    expect(root.hasAttribute('inert')).toBe(false);
    expect(focusedId()).toBe('opener');
  });

  it('leaves a previously inert root alone and reactivates a revealed dialog', () => {
    document.body.insertAdjacentHTML('afterbegin', '<main id="root" inert></main>');
    const menu = byId('menu');
    const leaveMenu = enterDialog(menu);
    const inner = addDialog();
    const leaveInner = enterDialog(inner);
    expect(menu.hasAttribute('inert')).toBe(true);
    inner.remove();
    leaveInner();
    expect(menu.hasAttribute('inert')).toBe(false);
    menu.remove();
    leaveMenu();
    expect(byId('root').hasAttribute('inert')).toBe(true);
  });

  it('focuses the first control, and the opener once the dialog is gone', () => {
    byId('opener').focus();
    const leave = enterDialog(byId('menu'));
    expect(focusedId()).toBe('close');
    byId('menu').remove();
    leave();
    expect(focusedId()).toBe('opener');
  });

  it('keeps focus in a dialog opened from a menu, then returns it to the menu’s opener', () => {
    byId('opener').focus();
    const leaveMenu = enterDialog(byId('menu'));
    byId('row').focus();
    const settings = addDialog();
    const leaveSettings = enterDialog(settings);
    byId('menu').remove();
    leaveMenu();
    expect(focusedId()).toBe('close2');
    settings.remove();
    leaveSettings();
    expect(focusedId()).toBe('opener');
  });

  it('leaves an open dialog alone while focus moves between two of its controls', () => {
    byId('opener').focus();
    const leaveMenu = enterDialog(byId('menu'));
    byId('row').focus();
    const settings = addDialog();
    const leaveSettings = enterDialog(settings);
    byId('menu').remove();
    // Tab: the first control has lost focus and the next one does not have it yet.
    byId('close2').addEventListener('focusout', leaveMenu);
    byId('close2').blur();
    expect(focusedId()).not.toBe('opener');
    settings.remove();
    leaveSettings();
    expect(focusedId()).toBe('opener');
  });

  it('returns to a control in the dialog behind when that is still open', () => {
    enterDialog(byId('menu'));
    byId('row').focus();
    const dialog = addDialog();
    const leave = enterDialog(dialog);
    dialog.remove();
    leave();
    expect(focusedId()).toBe('row');
  });

  it('moves focus out of sight of an open dialog that pulls it back', () => {
    const pullBack = () => {
      if (!byId('menu').contains(document.activeElement)) byId('close').focus();
    };
    document.addEventListener('focus', pullBack, true);
    byId('row').focus();
    enterDialog(addDialog());
    document.removeEventListener('focus', pullBack, true);
    expect(focusedId()).toBe('close2');
  });

  it('prefers [data-autofocus="true"] over an earlier [tabindex="0"] control', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML =
      '<div id="close2" tabindex="0"></div><div id="stay" tabindex="0" data-autofocus="true"></div>';
    document.body.append(dialog);
    byId('opener').focus();
    enterDialog(dialog);
    expect(focusedId()).toBe('stay');
  });

  it('focuses the first [tabindex="0"] inside a non-focusable [data-autofocus="true"] wrapper', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML =
      '<div id="close2" tabindex="0"></div><div data-autofocus="true"><div id="stay" tabindex="0"></div></div>';
    document.body.append(dialog);
    const pullBack = () => {
      if (!byId('menu').contains(document.activeElement)) byId('close').focus();
    };
    document.addEventListener('focus', pullBack, true);
    byId('row').focus();
    enterDialog(dialog);
    document.removeEventListener('focus', pullBack, true);
    expect(focusedId()).toBe('stay');
  });

  it('falls back to the first [tabindex="0"] if a [data-autofocus="true"] wrapper has no focusable child', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML =
      '<div id="close2" tabindex="0"></div><div data-autofocus="true"><div id="stay" tabindex="-1"></div></div>';
    document.body.append(dialog);
    byId('opener').focus();
    enterDialog(dialog);
    expect(focusedId()).toBe('close2');
  });
});

describe('focusPanel', () => {
  it('takes focus from the table or the page', () => {
    byId('opener').focus();
    focusPanel(byId('result'));
    expect(focusedId()).toBe('result');
  });

  it('waits for an open dialog to close when its opener is gone', () => {
    byId('opener').focus();
    const leave = enterDialog(byId('menu'));
    focusPanel(byId('result'));
    expect(focusedId()).toBe('close');
    byId('opener').remove();
    byId('menu').remove();
    leave();
    expect(focusedId()).toBe('result');
  });

  it('stays out of a lesson, whose card is in front', () => {
    document.body.insertAdjacentHTML('beforeend', '<div data-tutorial-overlay="1"></div>');
    byId('opener').focus();
    focusPanel(byId('result'));
    expect(focusedId()).toBe('opener');
  });
});
