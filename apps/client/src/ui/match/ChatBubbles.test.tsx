import type { Seat } from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { DISMISS_MS } from '../timing';
import { ChatBubbles } from './ChatBubbles';
import type { Position } from './seatColor';

const dimMock = vi.hoisted(() => ({
  dimensions: { width: 1280, height: 800 },
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flatten)) as Record<string, unknown>;
    }
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'web' },
    Text: ({ children, style }: { children?: ReactNode; style?: unknown }) => (
      <span data-style={style ? JSON.stringify(flatten(style)) : undefined}>{children}</span>
    ),
    View: forwardRef<HTMLDivElement, { children?: ReactNode; style?: unknown; testID?: string }>(
      ({ children, style, testID }, ref) => (
        <div
          ref={ref}
          data-testid={testID}
          data-style={style ? JSON.stringify(flatten(style)) : undefined}
        >
          {children}
        </div>
      ),
    ),
    useWindowDimensions: () => dimMock.dimensions,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const SEAT_TO_POS: Record<Seat, Position> = {
  0: 'bottom',
  1: 'right',
  2: 'top',
  3: 'left',
};

function readStyle(el: Element | null | undefined): Record<string, unknown> {
  const raw = el?.getAttribute('data-style');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

describe('ChatBubbles', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    dimMock.dimensions = { width: 1280, height: 800 };
    useGame.getState().reset();
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('clears all scheduled timers on unmount so no leaked timer dismisses chats later', async () => {
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    await act(async () => {
      useGame.getState().pushChat({ from: 0, text: 'hi', ts: Date.now() });
      useGame.getState().pushChat({ from: 1, text: 'yo', ts: Date.now() });
    });
    expect(vi.getTimerCount()).toBe(2);
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="chat-bubble-1"]')).not.toBeNull();

    await act(async () => root.unmount());
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS * 2);
    });
    expect(useGame.getState().chats).toHaveLength(2);
  });

  it('clears timers on match reset so match A cannot dismiss match B seq 0', async () => {
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    await act(async () => {
      useGame.getState().pushChat({ from: 0, text: 'match A', ts: Date.now() });
    });
    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 100);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')?.textContent).toBe('match A');

    // Resetting clears match A's timer immediately.
    await act(async () => {
      useGame.getState().reset();
    });
    expect(vi.getTimerCount()).toBe(0);

    // Match B reuses seq 0 — it must live for a full DISMISS_MS from arrival.
    await act(async () => {
      useGame.getState().pushChat({ from: 0, text: 'match B', ts: Date.now() });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')?.textContent).toBe('match B');

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 201);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')?.textContent).toBe('match B');

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).toBeNull();
  });

  it('replaces the timer when seq 0 is swapped in a single batched update', async () => {
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    await act(async () => {
      useGame.getState().pushChat({ from: 0, text: 'first', ts: Date.now() });
    });
    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 100);
    });
    await act(async () => {
      useGame.setState({
        chats: [{ seq: 0, from: 0, text: 'second', ts: Date.now() }],
      });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')?.textContent).toBe('second');

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 200);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).toBeNull();
  });

  it('displays bubbles for a full DISMISS_MS regardless of past or future server c.ts', async () => {
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    await act(async () => {
      useGame.getState().pushChat({ from: 2, text: 'past', ts: Date.now() - 60_000 });
      useGame.getState().pushChat({ from: 3, text: 'future', ts: Date.now() + 600_000 });
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')?.textContent).toBe('past');
    expect(host.querySelector('[data-testid="chat-bubble-1"]')?.textContent).toBe('future');

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 1);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="chat-bubble-1"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).toBeNull();
    expect(host.querySelector('[data-testid="chat-bubble-1"]')).toBeNull();
  });

  it('does not reset existing bubble timers when another message arrives', async () => {
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    await act(async () => {
      useGame.getState().pushChat({ from: 0, text: 'one', ts: Date.now() });
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
      useGame.getState().pushChat({ from: 1, text: 'two', ts: Date.now() });
    });
    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS - 1000);
    });
    expect(host.querySelector('[data-testid="chat-bubble-0"]')).toBeNull();
    expect(host.querySelector('[data-testid="chat-bubble-1"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(host.querySelector('[data-testid="chat-bubble-1"]')).toBeNull();
  });

  it('caps bubble maxWidth responsively and enables wrapping for 280-char messages', async () => {
    const longMessage = 'x'.repeat(280);
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
      useGame.getState().pushChat({ from: 'spectator', text: longMessage, ts: Date.now() });
    });
    let bubble = host.querySelector('[data-testid="chat-bubble-0"]');
    expect(bubble?.textContent).toBe(longMessage);
    expect(readStyle(bubble)).toMatchObject({ maxWidth: 280 });
    expect(readStyle(bubble?.querySelector('span'))).toMatchObject({
      flexShrink: 1,
      overflowWrap: 'anywhere',
      wordBreak: 'break-word',
    });

    dimMock.dimensions = { width: 240, height: 640 };
    await act(async () => {
      root.render(<ChatBubbles seatToPosition={SEAT_TO_POS} />);
    });
    bubble = host.querySelector('[data-testid="chat-bubble-0"]');
    expect(readStyle(bubble)).toMatchObject({ maxWidth: 192 });
  });
});
