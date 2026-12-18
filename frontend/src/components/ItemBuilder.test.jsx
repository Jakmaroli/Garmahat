/** The describe box offers a photo only when the API says photos can be read (Bedrock is on). */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ItemBuilder from './ItemBuilder';

const meta = (aiPhotos) => ({
  aiPhotos,
  categories: ['jacket', 'blanket'],
  freeSizeCategories: ['blanket'],
  groups: ['men', 'any'],
  groupSizes: { men: ['S', 'M', 'L'], any: ['S', 'M', 'L'] },
  conditions: ['new', 'gently_used'],
});

function openDescribeBox(aiPhotos) {
  const { container } = render(<ItemBuilder meta={meta(aiPhotos)} items={[]} onChange={() => {}} />);
  fireEvent.click(screen.getByText('Describe it instead'));
  return container;
}

afterEach(cleanup);

describe('ItemBuilder describe box', () => {
  it('is text only when AI is off', async () => {
    const container = openDescribeBox(false);
    await screen.findByText('Fill in the rows');
    expect(screen.queryByText('Add a photo')).toBeNull();
    expect(screen.queryByText('Change photo')).toBeNull();
    expect(screen.queryByText('Remove photo')).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it('is text only when the flag is missing', async () => {
    const { container } = render(<ItemBuilder meta={{ ...meta(undefined), aiPhotos: undefined }} items={[]} onChange={() => {}} />);
    fireEvent.click(screen.getByText('Describe it instead'));
    await screen.findByText('Fill in the rows');
    expect(screen.queryByText('Add a photo')).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it('does not mention photos in its empty-box message when AI is off', async () => {
    openDescribeBox(false);
    fireEvent.click(await screen.findByText('Fill in the rows'));
    const msg = await screen.findByText(/Write what you have/);
    expect(msg.textContent).not.toMatch(/photo/i);
  });

  it('offers a photo when AI is on', async () => {
    const container = openDescribeBox(true);
    expect(await screen.findByText('Add a photo')).toBeTruthy();
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
  });

  it('mentions a photo in its empty-box message when AI is on', async () => {
    openDescribeBox(true);
    fireEvent.click(await screen.findByText('Fill in the rows'));
    const msg = await screen.findByText(/Write what you have/);
    expect(msg.textContent).toMatch(/photo/i);
  });
});
