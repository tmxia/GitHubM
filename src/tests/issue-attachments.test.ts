import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AttachmentPermissionDenied, getGitHubAttachmentUrl, getIssueAttachmentRepository,
  uploadIssueAttachmentToRepository, validateAttachment,
} from '@/lib/issueAttachments';
import { createFileContent, getRepo } from '@/services/github';

vi.mock('@/services/github', () => ({ createFileContent: vi.fn(), getToken: () => 'test-token', getRepo: vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
});

function fakeFile(name: string, size: number, type = ''): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('issue attachment validation', () => {
  it('accepts a normal file', () => {
    expect(validateAttachment(fakeFile('a.png', 1024, 'image/png'))).toBeNull();
  });

  it('rejects empty file', () => {
    expect(validateAttachment(fakeFile('empty.txt', 0, 'text/plain'))).toContain('为空');
  });

  it('checks the repository size limit before uploading', () => {
    const limit = 8 * 1024 * 1024;
    expect(validateAttachment(fakeFile('clip.MP4', limit))).toBeNull();
    expect(validateAttachment(fakeFile('clip.MP4', limit + 1))).toContain('8 MB');
  });
});

describe('GitHub attachment links', () => {
  const url = 'https://github.com/user-attachments/assets/c444d649-184b-46af-ad54-cbcff66e68a4';

  it('recognizes native links without trusting arbitrary hosts', () => {
    expect(getGitHubAttachmentUrl(url)).toBe(url);
    expect(getGitHubAttachmentUrl('https://github.com.evil.example' + new URL(url).pathname)).toBeNull();
  });
});

describe('repository attachment upload', () => {
  const target = { owner: 'octocat', repo: 'demo', branch: 'main' };
  const file = fakeFile('clip.mp4', 2, 'video/mp4');
  const options = { file, target, token: 'test-token', signal: new AbortController().signal };

  it('offers repository upload only to repository writers', async () => {
    const data = { default_branch: 'main', permissions: { push: false } } as Awaited<ReturnType<typeof getRepo>>;
    vi.mocked(getRepo).mockResolvedValueOnce(data).mockResolvedValueOnce({
      ...data, permissions: { push: true, pull: true, admin: false },
    });
    await expect(getIssueAttachmentRepository('octocat', 'demo')).rejects.toBeInstanceOf(AttachmentPermissionDenied);
    await expect(getIssueAttachmentRepository('octocat', 'demo')).resolves.toEqual(target);
  });

  it('uploads through repository Contents with a link compatible with inline video', async () => {
    await expect(uploadIssueAttachmentToRepository(options)).resolves.toMatch(
      /^\[clip\.mp4\]\(https:\/\/raw\.githubusercontent\.com\/octocat\/demo\/main\/githubm-assets\/issues\/.+-clip\.mp4\)$/,
    );
    expect(createFileContent).toHaveBeenCalledWith('octocat', 'demo', expect.stringMatching(/\/issues\/.+-clip\.mp4$/),
      expect.objectContaining({ content: 'AAA=', branch: 'main' }));
  });

  it.each([
    [403, 'Resource not accessible by personal access token'],
    [404, 'Not Found'],
    [422, 'Repository rule violations: changes must be made through a pull request'],
  ])('reports write permission errors (HTTP %i)', async (status, message) => {
    vi.mocked(createFileContent).mockRejectedValueOnce(Object.assign(new Error(message), { status }));
    await expect(uploadIssueAttachmentToRepository(options)).rejects.toBeInstanceOf(AttachmentPermissionDenied);
  });

  it('preserves ordinary upload failures, including rate limiting and conflicts', async () => {
    const rateLimit = Object.assign(new Error('Forbidden'), { status: 403, rateLimited: true });
    const conflict = Object.assign(new Error('update conflict'), { status: 409 });
    vi.mocked(createFileContent).mockRejectedValueOnce(rateLimit).mockRejectedValueOnce(conflict);
    await expect(uploadIssueAttachmentToRepository(options)).rejects.toBe(rateLimit);
    await expect(uploadIssueAttachmentToRepository(options)).rejects.toBe(conflict);
  });
});
