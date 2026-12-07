// "What is this?" help (Req 8.29, P1): matching, the 25-word limit, the popover and plain-text rendering.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GlossaryHelp } from './GlossaryHelp';
import { findTerms, GLOSSARY, MAX_EXPLANATION_WORDS } from './glossary';

const names = (text: string) => findTerms(text).map((t) => t.term);

describe('glossary data (Property 35 support, Req 8.29)', () => {
  it('has the terms the spec names and every explanation is at most 25 words', () => {
    const terms = GLOSSARY.map((g) => g.term);
    for (const needed of ['bass line', 'chords', 'hi-hat', 'kick', 'snare', 'loop', 'key', 'scale']) {
      expect(terms).toContain(needed);
    }
    for (const g of GLOSSARY) {
      const words = g.explanation.trim().split(/\s+/).length;
      expect(words, g.term).toBeGreaterThanOrEqual(1);
      expect(words, g.term).toBeLessThanOrEqual(MAX_EXPLANATION_WORDS);
    }
  });

  it('has unique terms', () => {
    expect(new Set(GLOSSARY.map((g) => g.term.toLowerCase())).size).toBe(GLOSSARY.length);
  });
});

describe('findTerms', () => {
  it('matches whole words without regard to case', () => {
    expect(names('A steady BASS pattern')).toEqual(['bass line']);
    expect(names('Offbeat Hi-Hat groove')).toEqual(['hi-hat']);
    expect(names('hi hat and hihat')).toEqual(['hi-hat']);
  });

  it('matches aliases and plurals, and each term only once, in glossary order', () => {
    expect(names('Chord, chords and more chords over a bassline')).toEqual(['bass line', 'chords']);
    expect(names('Two kicks and a snare drum')).toEqual(['kick', 'snare']);
    expect(names('fast tempo')).toEqual(['BPM']);
  });

  it('does not match inside other words', () => {
    expect(names('a bassoon plays in a keyboard hall, a hatchet')).toEqual([]);
    expect(names('monkey turnkey')).toEqual([]);
  });

  it('returns nothing for text without terms', () => {
    expect(findTerms('')).toEqual([]);
    expect(names('Soft warm pad')).toEqual([]);
  });
});

describe('GlossaryHelp', () => {
  it('shows no button when no term matches', () => {
    const { container } = render(<GlossaryHelp text="Soft warm pad" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('opens a popover with each matched term and closes it with Escape', () => {
    render(<GlossaryHelp text="Driving bass with a steady kick" />);
    const button = screen.getByRole('button', { name: 'What is this?' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('tooltip')).toBeNull();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('bass line');
    expect(tip).toHaveTextContent('kick');
    expect(tip).not.toHaveTextContent('snare');
    expect(button).toHaveAttribute('aria-controls', tip.id);

    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('toggles with the button', () => {
    render(<GlossaryHelp text="chords" />);
    const button = screen.getByRole('button', { name: 'What is this?' });
    fireEvent.click(button);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
