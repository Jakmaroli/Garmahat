/**
 * The directions link must point at the home or not exist. These tests mostly check the "not exist"
 * half: a dead link, or a link for a pickup, is the bug a change here would quietly bring back.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Directions, { directionsUrl } from './Directions';

const home = { name: 'Chamundi Night Shelter', lat: 12.3052, lng: 76.6552 };

afterEach(cleanup);

describe('Directions', () => {
  it('links to the home for a drop-off, in a new tab with noopener', () => {
    render(<Directions home={home} handover="dropoff" />);
    const a = screen.getByRole('link', { name: /get directions/i });
    expect(a).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=12.3052,76.6552');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
  });

  it('says it opens in a new tab, for screen readers', () => {
    render(<Directions home={home} handover="dropoff" />);
    expect(screen.getByRole('link').textContent).toContain('opens in a new tab');
  });

  it('shows on the home page, where there is no handover', () => {
    render(<Directions home={home} />);
    expect(screen.getByRole('link', { name: /get directions/i })).toBeInTheDocument();
  });

  it('is absent for a pickup, since the home comes to the donor', () => {
    const { container } = render(<Directions home={home} handover="pickup" />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ['lat missing', { name: 'x', lng: 76.6 }],
    ['lng missing', { name: 'x', lat: 12.3 }],
    ['both null', { name: 'x', lat: null, lng: null }],
    ['not numbers', { name: 'x', lat: '12.3', lng: '76.6' }],
    ['NaN', { name: 'x', lat: Number.NaN, lng: 76.6 }],
    ['Infinity', { name: 'x', lat: 12.3, lng: Number.POSITIVE_INFINITY }],
  ])('is absent when the position is unusable: %s', (_label, h) => {
    const { container } = render(<Directions home={h} handover="dropoff" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is absent when there is no home at all', () => {
    const { container } = render(<Directions home={undefined} handover="dropoff" />);
    expect(container).toBeEmptyDOMElement();
    expect(directionsUrl(null)).toBeNull();
  });

  it('keeps a position of zero, which is a real coordinate', () => {
    expect(directionsUrl({ lat: 0, lng: 0 })).toContain('destination=0,0');
  });
});
