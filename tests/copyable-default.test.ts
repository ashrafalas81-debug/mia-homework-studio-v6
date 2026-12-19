import { it, expect } from 'vitest';
import fs from 'node:fs';
import { filesFor, FILE_LABELS } from '../src/v6/exportFile';
import type { V6Project } from '../src/v6/types';

it('offers the copyable PDF and Word by default, with Premium as the image-only alternative', () => {
  const doc = { kind: 'research' } as V6Project;
  const deck = { kind: 'deck' } as V6Project;
  expect(filesFor(doc)).toEqual(['classic_pdf', 'word', 'premium_pdf']);
  expect(filesFor(deck)).toEqual(['pptx', 'editable', 'deck_pdf']);
  expect(FILE_LABELS.premium_pdf).toMatch(/صور فقط/);

  const appSource = fs.readFileSync('src/App.tsx', 'utf8');
  const menuMatch = appSource.match(/className="dl-menu"[\s\S]*?<\/div>/);
  expect(menuMatch).toBeTruthy();
  const docBranch = menuMatch![0].split(' : ')[1] || '';

  const pdfIdx = docBranch.indexOf("act('pdf')");
  const wordIdx = docBranch.indexOf("act('word')");
  const premiumIdx = docBranch.indexOf("act('premium')");

  expect(pdfIdx).toBeGreaterThanOrEqual(0);
  expect(wordIdx).toBeGreaterThanOrEqual(0);
  expect(premiumIdx).toBeGreaterThanOrEqual(0);
  expect(pdfIdx).toBeLessThan(wordIdx);
  expect(wordIdx).toBeLessThan(premiumIdx);
  expect(docBranch.slice(pdfIdx, wordIdx)).toMatch(/نص قابل للنسخ/);
  expect(docBranch.slice(premiumIdx)).toMatch(/صور فقط|بدون نسخ نص/);
});
