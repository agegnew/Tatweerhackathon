import { describe, expect, it } from 'vitest';
import { ApiError } from '@liwa/api-client';
import { acceptFor, classifyFile, problemForError, problemForReason, restartable } from './policy';

const file = (type: string, size: number) => ({ type, size }) as File;

describe('media policy (mirror of the backend media.policy)', () => {
  it('accepts JPG/PNG/WebP photos up to 10 MB and MP4/MOV videos up to 100 MB', () => {
    expect(classifyFile(file('image/jpeg', 2_000_000), ['IMAGE', 'VIDEO'])).toEqual({ kind: 'IMAGE' });
    expect(classifyFile(file('image/webp', 10 * 1024 * 1024), ['IMAGE'])).toEqual({ kind: 'IMAGE' });
    expect(classifyFile(file('video/quicktime', 50_000_000), ['IMAGE', 'VIDEO'])).toEqual({ kind: 'VIDEO' });
    expect(classifyFile(file('image/png', 10 * 1024 * 1024 + 1), ['IMAGE'])).toEqual({ problem: 'tooLarge' });
    expect(classifyFile(file('video/mp4', 100 * 1024 * 1024 + 1), ['VIDEO'])).toEqual({ problem: 'tooLarge' });
  });

  it('refuses GIF, HEIC, unknown types, empty files and kinds the picker does not offer', () => {
    expect(classifyFile(file('image/gif', 1000), ['IMAGE'])).toEqual({ problem: 'type' });
    expect(classifyFile(file('image/heic', 1000), ['IMAGE'])).toEqual({ problem: 'type' });
    expect(classifyFile(file('', 1000), ['IMAGE'])).toEqual({ problem: 'type' });
    expect(classifyFile(file('video/mp4', 1000), ['IMAGE'])).toEqual({ problem: 'type' });
    expect(classifyFile(file('image/png', 0), ['IMAGE'])).toEqual({ problem: 'notPhoto' });
    expect(acceptFor(['IMAGE'])).toBe('image/jpeg,image/png,image/webp');
  });

  it('maps the server reasons of a rejected or quarantined asset', () => {
    expect(problemForReason('UNRECOGNIZED_CONTENT: not an image', 'IMAGE')).toBe('notPhoto');
    expect(problemForReason('UNSUPPORTED_VIDEO', 'VIDEO')).toBe('badVideo');
    expect(problemForReason('DURATION_EXCEEDED', 'VIDEO')).toBe('tooLong');
    expect(problemForReason('DIMENSIONS_OUT_OF_RANGE', 'IMAGE')).toBe('dimensions');
    expect(problemForReason('SIZE_MISMATCH', 'IMAGE')).toBe('unfinished');
    expect(problemForReason(undefined, 'IMAGE')).toBe('unfinished');
    expect(restartable('unfinished')).toBe(true);
    expect(restartable('type')).toBe(false);
  });

  it('maps API and transport failures', () => {
    expect(problemForError(new ApiError(0, 'NETWORK_ERROR', 'x'))).toBe('offline');
    expect(problemForError(new ApiError(422, 'UNSUPPORTED_MEDIA_TYPE', 'x'))).toBe('type');
    expect(problemForError(new ApiError(413, 'HTTP_413', 'x'))).toBe('tooLarge');
    expect(problemForError(new ApiError(403, 'PERMISSION_DENIED', 'x'))).toBe('permission');
    expect(problemForError(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe('rateLimited');
    expect(problemForError(new ApiError(422, 'BUSINESS_NOT_OPERATIONAL', 'x'))).toBe('closed');
    expect(problemForError(new ApiError(409, 'UPLOAD_MISSING', 'x'))).toBe('unfinished');
    expect(problemForError(new Error('boom'))).toBe('generic');
  });
});
