import { describe, expect, it, vi } from 'vitest';

import { fitMapToBBox, TRACK_FIT_MARGIN_PX } from './trackLayers';

describe('fitMapToBBox', () => {
  it('passes only the breathing margin to fitBounds so persistent setPadding is never doubled', () => {
    const fitBounds = vi.fn();
    const easeTo = vi.fn();

    fitMapToBBox(
      { fitBounds, easeTo },
      { min_lat: 42.24, max_lat: 42.25, min_lng: 1.7, max_lng: 1.71 },
    );

    expect(easeTo).not.toHaveBeenCalled();
    expect(fitBounds).toHaveBeenCalledWith(
      [
        [1.7, 42.24],
        [1.71, 42.25],
      ],
      {
        padding: TRACK_FIT_MARGIN_PX,
        maxZoom: 15,
        duration: 500,
      },
    );
  });

  it('falls back to easeTo without overriding map padding for a degenerate bbox', () => {
    const fitBounds = vi.fn();
    const easeTo = vi.fn();

    fitMapToBBox(
      { fitBounds, easeTo },
      { min_lat: 42.24, max_lat: 42.24, min_lng: 1.7, max_lng: 1.7 },
    );

    expect(fitBounds).not.toHaveBeenCalled();
    expect(easeTo).toHaveBeenCalledWith({
      center: [1.7, 42.24],
      zoom: 14,
      duration: 450,
    });
  });
});
