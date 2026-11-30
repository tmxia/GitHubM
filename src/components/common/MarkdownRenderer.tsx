

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import rehypeRaw from 'rehype-raw';
import { useNavigate } from 'react-router-dom';
import IssueVideoAttachment from '@/components/common/IssueVideoAttachment';
import { getHostedIssueVideo } from '@/lib/issueAttachments';
import { getIssueVideoAttachment } from '@/lib/repoFilePreview';

export interface RepoLinkContext {
  branch?: string;
  owner: string;
  repo: string;

  ref?: string;

  path?: string;
}

interface MarkdownRendererProps {
  onLinkClick?: (href: string) => Promise<boolean>;
  /** 判断锚点能否被本页处理；必须是纯函数，不能在 render 阶段触发跳转/请求/toast */
  onAnchor?: (anchor: string) => boolean;
  /** 锚点真正被点击时回调，由宿主负责按需加载并定位 */
  onAnchorClick?: (anchor: string) => void;
  content: string;
  className?: string;

  repoContext?: RepoLinkContext;
  /** 命中 issue 视频附件链接时，在正文内联播放该视频 */
  inlineIssueVideos?: boolean;
}

const ABSOLUTE_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function normalizeRepoPath(input: string): string {
  const out: string[] = [];
  for (const raw of input.split('/')) {
    const seg = raw.trim();
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx < 0 ? '' : path.slice(0, idx);
}

export function isReadmeFilePath(path: string | undefined): boolean {
  if (!path) return false;
  const base = path.split('/').pop() || '';
  return /^readme([._-].*)?\.(md|markdown|mdown|mkd|mdx)$/i.test(base);
}

function splitHref(href: string): { pathPart: string; query: string; hash: string } {
  let rest = href;
  let hash = '';
  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    hash = rest.slice(hashIdx);
    rest = rest.slice(0, hashIdx);
  }
  let query = '';
  const queryIdx = rest.indexOf('?');
  if (queryIdx >= 0) {
    query = rest.slice(queryIdx);
    rest = rest.slice(0, queryIdx);
  }
  return { pathPart: rest, query, hash };
}

function encodeRepoPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function rawFileUrl(ctx: RepoLinkContext, path: string): string {
  const ref = ctx.ref || 'HEAD';
  return `https://raw.githubusercontent.com/${ctx.owner}/${ctx.repo}/${encodeURIComponent(ref)}/${encodeRepoPath(path)}`;
}

export function resolveMarkdownHref(
  href: string | undefined,
  ctx?: RepoLinkContext
): { kind: 'anchor'; href: string } | { kind: 'internal'; path: string; hash: string } | { kind: 'external'; href: string } | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('#')) return { kind: 'anchor', href: trimmed };

  const { pathPart, query, hash } = splitHref(trimmed);

  if (ABSOLUTE_SCHEME.test(pathPart) || pathPart.startsWith('//')) {
    const absolute = pathPart.startsWith('//') ? `https:${pathPart}` : pathPart;

    if (ctx) {
      try {
        const url = new URL(absolute);
        if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
          const segments = url.pathname.split('/').filter(Boolean);

          if (
            segments.length >= 5 &&
            segments[0].toLowerCase() === ctx.owner.toLowerCase() &&
            segments[1].toLowerCase() === ctx.repo.toLowerCase() &&
            ['blob', 'tree', 'raw'].includes(segments[2])
          ) {
            const targetPath = normalizeRepoPath(segments.slice(4).join('/'));
            if (segments[2] === 'raw') {
              return { kind: 'external', href: rawFileUrl(ctx, targetPath) };
            }
            return { kind: 'internal', path: targetPath, hash };
          }
        }
        if (url.hostname === 'raw.githubusercontent.com') {
          const segments = url.pathname.split('/').filter(Boolean);
          if (
            segments.length >= 4 &&
            segments[0].toLowerCase() === ctx.owner.toLowerCase() &&
            segments[1].toLowerCase() === ctx.repo.toLowerCase()
          ) {
            return { kind: 'internal', path: normalizeRepoPath(segments.slice(3).join('/')), hash };
          }
        }
      } catch {
        // 非法 URL，按普通外链处理
      }
    }
    return { kind: 'external', href: `${absolute}${query}${hash}` };
  }

  if (!ctx) return { kind: 'external', href: trimmed };

  const baseDir = dirname(ctx.path || '');
  const resolved = trimmed.startsWith('/')
    ? normalizeRepoPath(pathPart)
    : normalizeRepoPath(`${baseDir}/${pathPart}`);

  return { kind: 'internal', path: resolved, hash };
}

export function resolveMarkdownImage(src: string | undefined, ctx?: RepoLinkContext): string | undefined {
  if (!src) return src;
  const trimmed = src.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return trimmed;
  if (ABSOLUTE_SCHEME.test(trimmed) || trimmed.startsWith('//')) {
    return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  }
  if (!ctx) return trimmed;

  const baseDir = dirname(ctx.path || '');
  const resolved = trimmed.startsWith('/')
    ? normalizeRepoPath(trimmed)
    : normalizeRepoPath(`${baseDir}/${trimmed}`);
  return rawFileUrl(ctx, resolved);
}

export default function MarkdownRenderer({ content, className, repoContext, inlineIssueVideos, onLinkClick, onAnchor, onAnchorClick }: MarkdownRendererProps) {
  const navigate = useNavigate();

  return (
    <div className={`markdown-body ${className || ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight, rehypeRaw]}
        components={{

          img: ({ src, alt, node: _node, ...props }) => (
            <img
              src={resolveMarkdownImage(typeof src === 'string' ? src : undefined, repoContext)}
              alt={alt || ''}
              {...props}
              loading="lazy"
              className="max-w-full rounded"
            />
          ),

          a: ({ href, children, node: _node, ...props }) => {
            const rawHref = typeof href === 'string' ? href : undefined;
            const hostedVideo = inlineIssueVideos ? getHostedIssueVideo(rawHref) : null;
            if (hostedVideo) {
              return (
                <>
                  <video
                    aria-label={hostedVideo.filename}
                    className="my-2 block max-h-[65dvh] w-full max-w-2xl rounded-lg bg-black"
                    controls
                    playsInline
                    preload="none"
                    src={hostedVideo.url}
                  />
                  <a href={hostedVideo.url} target="_blank" rel="noopener noreferrer">{children}</a>
                </>
              );
            }

            // Issue 视频附件：命中则内联播放器，下方保留原链接。
            const video = inlineIssueVideos && repoContext
              ? getIssueVideoAttachment(rawHref, repoContext.owner, repoContext.repo)
              : null;
            if (video && repoContext) {
              return (
                <>
                  <IssueVideoAttachment key={video.url} owner={repoContext.owner} repo={repoContext.repo} media={video} />
                  <a href={video.url} target="_blank" rel="noopener noreferrer">{children}</a>
                </>
              );
            }

            // 页内锚点优先：`#issuecomment-123`，交给宿主处理，避免在 app 内跳出到浏览器。
            // 这里只做「能不能处理」的纯判断，真正跳转放到 onClick，
            // 否则 render 阶段触发副作用，一屏多条引用会一次性触发多次。
            if (onAnchor && rawHref) {
              const anchorHash = rawHref.startsWith('#') ? rawHref.slice(1) : '';
              if (anchorHash && onAnchor(anchorHash)) {
                return (
                  <a
                    href={`#${anchorHash}`}
                    {...props}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      onAnchorClick?.(anchorHash);
                    }}
                  >
                    {children}
                  </a>
                );
              }
            }

            // 同仓库 issue/PR 链接带的 hash（引用块出处链接就是这种形态），也交宿主定位。
            if (onAnchor && rawHref && /#issue(comment)?-/.test(rawHref)) {
              const sameRepo =
                !!repoContext &&
                new RegExp(`github\\.com/${repoContext.owner}/${repoContext.repo}/`, 'i').test(rawHref);
              const hash = rawHref.slice(rawHref.indexOf('#') + 1);
              if (sameRepo && onAnchor(hash)) {
                return (
                  <a
                    href={`#${hash}`}
                    {...props}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      onAnchorClick?.(hash);
                    }}
                  >
                    {children}
                  </a>
                );
              }
            }

            const target = resolveMarkdownHref(rawHref, repoContext);

            if (target?.kind === 'internal') {

              const isReadmeSwitch =
                !!repoContext && isReadmeFilePath(target.path);
              const to = isReadmeSwitch
                ? `/repos/${repoContext!.owner}/${repoContext!.repo}?readme=${encodeURIComponent(target.path || 'README.md')}${target.hash}`
                : `/repos/${repoContext!.owner}/${repoContext!.repo}/code${target.path ? `/${target.path}` : ''}${target.hash}`;
              return (
                <a
                  href={`#${to}`}
                  {...props}
                  onClick={async (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();

                    if (onLinkClick) {
                      const handled = await onLinkClick(href || '');
                      if (handled) return;
                    }

                    navigate(to);
                  }}
                >
                  {children}
                </a>
              );
            }

            const isExternal = target?.kind === 'external';
            return (
              <a
                href={isExternal ? target.href : href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                {...props}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}