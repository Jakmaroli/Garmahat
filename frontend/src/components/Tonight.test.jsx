/**
 * The forecast line must print real numbers or nothing at all. These tests mostly check the
 * "nothing at all" half, since that is the rule a bug would quietly break.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import Tonight, { ColdTag } from './Tonight';

const fresh = (lowC, isCold) => ({ lowC, isCold, atIso: '2026-12-19T05:00:00+05:30', fetchedAt: 1 });

describe('Tonight', () => {
  it('shows the figure, the threshold and the source', () => {
    const { container } = render(<Tonight tonight={{ coldAtOrBelowC: 16, cities: { Mysuru: fresh(15.4, true) } }} />);
    expect(screen.getByText(/15\.4/)).toBeInTheDocument();
    expect(container.textContent).toContain('Open-Meteo');
    expect(container.textContent).toContain('16');
  });

  it('marks only the cold cities', () => {
    const { container } = render(
      <Tonight tonight={{ coldAtOrBelowC: 16, cities: { Mysuru: fresh(15.4, true), Bengaluru: fresh(17.2, false) } }} />,
    );
    expect(container.querySelectorAll('.tonight__cold')).toHaveLength(1);
  });

  it('puts the coldest city first', () => {
    const { container } = render(
      <Tonight tonight={{ coldAtOrBelowC: 16, cities: { Bengaluru: fresh(17.2, false), Mysuru: fresh(15.4, true) } }} />,
    );
    const places = [...container.querySelectorAll('.tonight__place')].map((e) => e.textContent);
    expect(places).toEqual(['Mysuru', 'Bengaluru']);
  });

  it('shows one city when asked for one', () => {
    const { container } = render(
      <Tonight city="Mysuru" tonight={{ coldAtOrBelowC: 16, cities: { Mysuru: fresh(15.4, true), Bengaluru: fresh(17.2, false) } }} />,
    );
    expect(container.textContent).toContain('Mysuru');
    expect(container.textContent).not.toContain('Bengaluru');
  });

  it('renders nothing when there is no forecast', () => {
    for (const value of [undefined, null, {}, { cities: {} }, { cities: null }]) {
      const { container } = render(<Tonight tonight={value} />);
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('renders nothing when a city record has no temperature', () => {
    const { container } = render(<Tonight tonight={{ coldAtOrBelowC: 16, cities: { Mysuru: { isCold: true } } }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('falls back to no threshold text rather than printing undefined', () => {
    const { container } = render(<Tonight tonight={{ cities: { Mysuru: fresh(15.4, true) } }} />);
    expect(container.textContent).toContain('Open-Meteo');
    expect(container.textContent).not.toContain('undefined');
  });
});

describe('ColdTag', () => {
  it('appears only for a cold city with a real figure', () => {
    const tonight = { cities: { Mysuru: fresh(15.4, true), Bengaluru: fresh(17.2, false) } };
    expect(render(<ColdTag tonight={tonight} city="Mysuru" />).container).not.toBeEmptyDOMElement();
    expect(render(<ColdTag tonight={tonight} city="Bengaluru" />).container).toBeEmptyDOMElement();
    expect(render(<ColdTag tonight={tonight} city="Hubballi" />).container).toBeEmptyDOMElement();
    expect(render(<ColdTag tonight={undefined} city="Mysuru" />).container).toBeEmptyDOMElement();
  });
});
