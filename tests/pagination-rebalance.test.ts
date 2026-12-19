import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface TextCall {
  text: string;
  x: number;
  y: number;
  align?: string;
  fontSize: number;
}

const hoisted = vi.hoisted(() => {
  const capturedPages: TextCall[][] = [];
  let activeTitle = '';

  class MockJsPDF {
    private currentPage = 1;
    private currentFontSize = 16;
    private pages: TextCall[][] = [[]];

    constructor(_options?: Record<string, unknown>) {
      capturedPages.length = 0;
      capturedPages.push(this.pages[0]);
    }

    addFileToVFS = vi.fn();
    addFont = vi.fn();
    setFont = vi.fn();
    setTextColor = vi.fn();
    setFillColor = vi.fn();
    setDrawColor = vi.fn();
    rect = vi.fn();
    roundedRect = vi.fn();
    line = vi.fn();
    setProperties = vi.fn();

    setFontSize = vi.fn((size: number) => {
      this.currentFontSize = size;
    });

    splitTextToSize = vi.fn((text: string, _maxWidth: number): string[] => {
      if (text === activeTitle) {
        return [text];
      }
      const words = text.trim().split(/\s+/).filter(Boolean);
      return words.length > 0 ? words : [''];
    });

    addPage = vi.fn(() => {
      const next: TextCall[] = [];
      this.pages.push(next);
      capturedPages.push(next);
      this.currentPage = this.pages.length;
    });

    getNumberOfPages = vi.fn(() => this.pages.length);

    setPage = vi.fn((page: number) => {
      this.currentPage = page;
    });

    text = vi.fn(
      (
        value: string | string[],
        x: number,
        y: number,
        options?: { align?: string }
      ) => {
        const str = Array.isArray(value) ? value.join(' ') : String(value);
        const pageBucket = this.pages[this.currentPage - 1];
        if (pageBucket) {
          pageBucket.push({
            text: str,
            x,
            y,
            align: options?.align,
            fontSize: this.currentFontSize,
          });
        }
      }
    );

    output = vi.fn((_type: string) => new Blob(['mock-pdf'], { type: 'application/pdf' }));
  }

  return {
    MockJsPDF,
    capturedPages,
    setActiveTitle(title: string) {
      activeTitle = title;
    },
  };
});

vi.mock('jspdf', () => ({
  jsPDF: hoisted.MockJsPDF,
}));

import { buildPremium } from '../src/convert/premium';

const isFooterCall = (call: TextCall): boolean =>
  call.y === 286 && call.align === 'center' && /^\d+$/.test(call.text);

describe('buildPremium pagination rebalance', () => {
  beforeEach(() => {
    hoisted.capturedPages.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array([0, 1, 2, 3]).buffer,
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('rebalances a 64-line body from 30/32/2 into 30/30/4 without overlap or token loss', async () => {
    const title = 'Pagination Rebalance Test Title';
    hoisted.setActiveTitle(title);

    const tokens = Array.from({ length: 64 }, (_, i) => `TOKEN_${String(i + 1).padStart(2, '0')}`);
    const text = tokens.join(' ');
    const controller = new AbortController();
    const report = vi.fn();

    const result = await buildPremium(
      title,
      [{ kind: 'body', text }],
      'university',
      16,
      controller.signal,
      report
    );

    expect(result.pages).toBe(3);
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]).toBeInstanceOf(Blob);
    expect(hoisted.capturedPages).toHaveLength(3);

    const contentPages = hoisted.capturedPages.map((page) =>
      page.filter((call) => !isFooterCall(call))
    );

    // No empty pages
    for (const page of contentPages) {
      expect(page.length).toBeGreaterThan(0);
    }

    // Page 1 has title + 30 body lines; Page 2 has 30 body lines; Page 3 has 4 body lines
    expect(contentPages[0][0].text).toBe(title);
    const page1Body = contentPages[0].slice(1);
    const page2Body = contentPages[1];
    const page3Body = contentPages[2];

    expect(page1Body).toHaveLength(30);
    expect(page2Body).toHaveLength(30);
    expect(page3Body).toHaveLength(4);

    // Exact line order preserved against unique tokens
    const renderedTokens = [
      ...page1Body.map((c) => c.text),
      ...page2Body.map((c) => c.text),
      ...page3Body.map((c) => c.text),
    ];
    expect(renderedTokens).toEqual(tokens);

    // Strictly increasing y-coordinates on each page (no overlap) and above footer divider
    for (const page of contentPages) {
      for (let i = 1; i < page.length; i++) {
        expect(page[i].y).toBeGreaterThan(page[i - 1].y);
      }
      for (const call of page) {
        expect(call.y).toBeLessThan(279);
      }
    }
  });

  it('renders a short single-page document cleanly without extra pages', async () => {
    const title = 'Short Single Page Title';
    hoisted.setActiveTitle(title);

    const tokens = ['ALPHA', 'BETA', 'GAMMA', 'DELTA'];
    const controller = new AbortController();
    const report = vi.fn();

    const result = await buildPremium(
      title,
      [{ kind: 'body', text: tokens.join(' ') }],
      'university',
      16,
      controller.signal,
      report
    );

    expect(result.pages).toBe(1);
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]).toBeInstanceOf(Blob);
    expect(hoisted.capturedPages).toHaveLength(1);

    const content = hoisted.capturedPages[0].filter((call) => !isFooterCall(call));
    expect(content[0].text).toBe(title);
    expect(content.slice(1).map((c) => c.text)).toEqual(tokens);

    for (let i = 1; i < content.length; i++) {
      expect(content[i].y).toBeGreaterThan(content[i - 1].y);
    }
  });
});
