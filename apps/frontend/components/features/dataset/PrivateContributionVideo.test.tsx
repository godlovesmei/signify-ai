import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { ID } from '@/tests/datasetFixtures';
import { DatasetApiError } from '@/lib/dataset/api';
import PrivateContributionVideo from './PrivateContributionVideo';
const { playback, sequence } = vi.hoisted(() => ({ playback: vi.fn(), sequence: vi.fn() }));
vi.mock('@/lib/dataset/api', async original => ({ ...await original<typeof import('@/lib/dataset/api')>(), datasetApi: { playback, sequence } }));
function show() { return render(<NextIntlClientProvider locale="en" messages={messages}><PrivateContributionVideo id={ID} /></NextIntlClientProvider>); }
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local-preview');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  sequence.mockReset().mockImplementation(async (_id, _signal, manifest, frame) => {
    manifest({ frames: [[0, 4], [360, 4], [700, 4]], duration_ms: 900 });
    for (let i = 0; i < 3; i++) frame(new Blob([String(i)], { type: "image/jpeg" }));
  });
  playback.mockReset().mockResolvedValue(new Blob(['preview'], { type: 'video/webm' }));
});
afterEach(() => vi.useRealTimers());
describe('private video playback', () => {
  it('loads on demand and continues after the former signed URL expiry', async () => {
    vi.useFakeTimers();
    const { container } = show();
    expect(playback).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Load private video' })));
    expect(container.querySelector('video')).toHaveAttribute('src', 'blob:local-preview');
    act(() => vi.advanceTimersByTime(3600000));
    expect(container.querySelector('video')).toHaveAttribute('src', 'blob:local-preview');
    expect(playback).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
  });
  it('replays without fetching another URL and revokes the memory copy when closed', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const { container, unmount } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Load private video' }));
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    const video = container.querySelector('video')!;
    video.currentTime = 4;
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(video.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(1);
    expect(playback).toHaveBeenCalledTimes(1);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-preview');
  });
  it('auto-retries once with compat=1 on raw video decode error and stops without infinite loops', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let index = 0;
    vi.mocked(URL.createObjectURL).mockImplementation(() => 'blob:local-preview-' + index++);
    playback
      .mockResolvedValueOnce(new Blob(['raw-webm'], { type: 'video/webm' }))
      .mockResolvedValueOnce(new Blob(['compat-mp4'], { type: 'video/mp4' }))
      .mockResolvedValueOnce(new Blob(['compat-mp4-retry'], { type: 'video/mp4' }));
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Load private video' }));
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:local-preview-0'));
    const initialVideo = container.querySelector('video')!;
    expect(initialVideo).toHaveAttribute('playsinline');
    expect(initialVideo).toHaveAttribute('preload', 'metadata');

    // First decode failure on raw stream triggers automatic single compat=1 retry and revokes old blob URL
    fireEvent.error(initialVideo);
    await waitFor(() => expect(playback).toHaveBeenCalledTimes(2));
    expect(playback).toHaveBeenNthCalledWith(2, ID, expect.any(AbortSignal), { compat: true });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-preview-0');
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:local-preview-1'));

    // Second failure on compat=1 stream does NOT loop — renders playback error state and permits manual replay
    fireEvent.error(container.querySelector('video')!);
    expect(screen.getByText(/video could not be played/)).toBeInTheDocument();
    expect(playback).toHaveBeenCalledTimes(2);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-preview-1');

    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await waitFor(() => expect(playback).toHaveBeenCalledTimes(3));
    expect(playback).toHaveBeenNthCalledWith(3, ID, expect.any(AbortSignal), { compat: true });
    warn.mockRestore();
  });

  it('requests compat=1 upfront without failing first when browser cannot play raw mimeType', async () => {
    const canPlay = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type => {
      if (type === 'video/mp4') return 'probably';
      return '';
    });
    playback.mockResolvedValueOnce(new Blob(['compat-mp4'], { type: 'video/mp4' }));
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PrivateContributionVideo id={ID} mimeType="video/webm" />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Load private video' }));
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    expect(playback).toHaveBeenCalledTimes(1);
    expect(playback).toHaveBeenCalledWith(ID, expect.any(AbortSignal), { compat: true });
    canPlay.mockRestore();
  });
  it('does not render media when the server denies current access', async () => {
    playback.mockRejectedValue(new DatasetApiError(403, 'operation_forbidden'));
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Load private video' }));
    await screen.findByRole('alert');
    expect(container.querySelector('video')).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('seeks and replays a purged sequence without fetching raw media or reading storage again', async () => {
    let index = 0;
    vi.mocked(URL.createObjectURL).mockImplementation(() => 'blob:frame-' + index++);
    const { unmount } = render(<NextIntlClientProvider locale="en" messages={messages}>
      <PrivateContributionVideo id={ID} rawRetentionState="PURGED" />
    </NextIntlClientProvider>);
    const picture = await screen.findByRole('img', { name: 'Contribution preview' });
    expect(picture).toHaveAttribute('src', 'blob:frame-0');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '350' } });
    expect(picture).toHaveAttribute('src', 'blob:frame-0');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '360' } });
    expect(picture).toHaveAttribute('src', 'blob:frame-1');
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(picture).toHaveAttribute('src', 'blob:frame-0');
    fireEvent.click(screen.getByRole('button', { name: 'Pause preview' }));
    expect(screen.getByRole('button', { name: 'Play preview' })).toBeInTheDocument();
    expect(playback).not.toHaveBeenCalled();
    expect(sequence).toHaveBeenCalledTimes(1);
    unmount();
    expect(sequence.mock.calls[0][1].aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
  });

  it('switches after a retention race and can retry an unavailable sequence', async () => {
    playback.mockRejectedValueOnce(new DatasetApiError(410, 'raw_video_purged'));
    sequence.mockRejectedValueOnce(new Error('Artifact unavailable'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Load private video' }));
    expect(await screen.findByText(/preprocessed frames could not be loaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('img', { name: 'Contribution preview' })).toBeInTheDocument();
    expect(playback).toHaveBeenCalledTimes(1);
    expect(sequence).toHaveBeenCalledTimes(2);
  });
});
