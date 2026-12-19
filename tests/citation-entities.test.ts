import { describe, it, expect } from 'vitest';
import { Provider } from '../server/ai';
import { Section, cited, ref, type Source } from '../shared/model';

const syntheticSource: Source = {
  id: 'src-bjorck-1',
  title: 'Synthetic Record &amp;ndash; Bj&amp;amp;#xf6;rck',
  authors: ['Bj&amp;amp;#xf6;rck&#160;A', 'Lindqvist B'],
  year: '2024',
  journal: 'Journal of Synthetic Testing &amp;amp; Methods',
  pmid: null,
  doi: '10.1000/synthetic.2024.001',
  url: 'https://example.org/synthetic-2024',
  abstract: 'Synthetic abstract for entity decoding verification.',
  accessLevel: 'abstract',
  publicationTypes: ['Journal Article'],
  retracted: false,
  concerns: [],
  retrievedAt: '2026-01-01T00:00:00Z',
};

describe('citation and model-boundary HTML entity decoding', () => {
  it('decodes nested HTML entities at the Provider.generateStructured boundary in paragraphs and table cells', async () => {
    const rawSectionPayload = {
      id: 'sec-1',
      heading: 'Bj&amp;amp;#xf6;rck &amp;ndash; Overview',
      paragraphs: [
        {
          text: 'Summary by Bj&amp;amp;#xf6;rck &amp;amp; colleagues (5&amp;deg;C &amp;plusmn; 1).',
          sourceIds: [syntheticSource.id],
        },
      ],
      tables: [
        {
          title: 'Table &amp;mdash; Bj&amp;#xf6;rck',
          headers: ['Author', 'Range'],
          rows: [['Bj&amp;amp;#xf6;rck', '20&amp;deg;C &amp;ndash; 25&amp;deg;C']],
          sourceIds: [syntheticSource.id],
        },
      ],
      diagram: null,
    };

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl-mock',
          model: 'llama-3.3-70b-versatile',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify(rawSectionPayload),
              },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 34,
            total_tokens: 46,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    const provider = new Provider(
      'groq',
      { GROQ_API_KEY: 'test-key' } as any,
      mockFetch,
      'llama-3.3-70b-versatile'
    );

    const { data } = await provider.generateStructured(
      Section,
      'Return a valid section.',
      'Generate synthetic section.',
      512
    );

    expect(data.heading).toBe('Björck – Overview');
    expect(data.paragraphs[0].text).toBe('Summary by Björck & colleagues (5°C ± 1).');
    expect(data.paragraphs[0].sourceIds).toEqual(['src-bjorck-1']);
    expect(data.tables[0].title).toBe('Table — Björck');
    expect(data.tables[0].rows[0]).toEqual(['Björck', '20°C – 25°C']);
    expect(data.tables[0].sourceIds).toEqual(['src-bjorck-1']);
  });

  it('decodes nested author entities in cited() APA/Harvard and ref() while keeping Vancouver numeric and source ID unchanged', () => {
    const sources = [syntheticSource];

    expect(cited('Finding.', ['src-bjorck-1'], sources, 'APA')).toBe(
      'Finding. (Björck et al., 2024)'
    );
    expect(cited('Finding.', ['src-bjorck-1'], sources, 'Harvard')).toBe(
      'Finding. (Björck et al., 2024)'
    );
    expect(cited('Finding.', ['src-bjorck-1'], sources, 'Vancouver')).toBe(
      'Finding. [1]'
    );

    for (const style of ['APA', 'Harvard', 'Vancouver'] as const) {
      const formatted = ref(syntheticSource, style);
      expect(formatted).toContain('Björck A, Lindqvist B');
      expect(formatted).not.toContain('&#xf6;');
      expect(formatted).not.toContain('&amp;');
    }

    expect(syntheticSource.id).toBe('src-bjorck-1');
  });
});
