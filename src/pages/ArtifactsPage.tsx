
import { useState, useEffect, useCallback, memo } from 'react';
import { lsGetJSON, lsSetJSON } from '@/lib/storage';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  GitBranch,
  Package,
  Plus,
  Download,
  Trash2,
  Tag,
  Clock,
  FileArchive,
  ChevronDown,
  Share2,
  Zap,
  Archive,
  Loader2,

  Tags,
  CheckSquare,} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  getReleases,
  createRelease,
  uploadReleaseAsset,
  getRepoArtifacts,
  deleteArtifact,
  deleteRelease,
  getToken,
  formatRelativeTime,
  type GitHubRelease,
  type GitHubArtifact,
  type GitHubReleaseAsset,
  getTags,
  deleteTag,
  type GitHubTag,
  clearApiCache,
} from '@/services/github';
import { pageCache } from '@/lib/page-cache';
import {
  RELEASE_UPLOAD_RESULT_EVENT,
  buildReleaseAssetUploadUrl,
  getReleaseUploadBridge,
  uploadLocalFileToRelease,
  type ReleaseUploadResultDetail,
} from '@/lib/releaseUpload';
import { logDebug } from '@/lib/debugLog';
import { toast } from 'sonner';
import i18n from "@/i18n";
import { useRepoPermissions } from '@/hooks/use-repo-permissions';
import PullToRefresh from '@/components/common/PullToRefresh';
import MarkdownRenderer from '@/components/common/MarkdownRenderer';
import { gqlGetTags } from '@/services/github-graphql';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 按产物文件名归类安装包 / 网页包，用于行内类型小标识；识别不出返回 null。 */
function artifactKind(name: string): string | null {
  if (/apk/i.test(name)) return 'APK';
  if (/web|dist|pages|html|zipball/i.test(name)) return 'Web';
  return null;
}

async function downloadWithAuth(asset: { url: string; browser_download_url: string; name: string }): Promise<void> {
  const token = getToken();
  if (!token) {
    toast.error(i18n.t('请先登录后再下载'));
    return;
  }

  const bridge = (window as unknown as { AndroidBridge?: { downloadFile?: (u: string, f: string, t: string) => void } }).AndroidBridge;
  logDebug('info', 'download', `开始下载资产: ${asset.name} url=${asset.url}`);
  if (bridge?.downloadFile) {
    bridge.downloadFile(asset.url, asset.name, token);
    logDebug('info', 'download', `已交给原生下载: ${asset.name}`);
    toast.success(`开始下载 ${asset.name}`);
    return;
  }

  window.open(asset.browser_download_url, '_blank', 'noopener,noreferrer');
  logDebug('info', 'download', `浏览器兜底打开: ${asset.name}`);
  toast.success(`已在新标签页中打开 ${asset.name} 的下载链接`);
}

const ASSET_MAX_SEEN_KEY = 'asset_max_seen_v1';

function readMaxSeenMap(): Record<string, number> {
  return lsGetJSON<Record<string, number>>(ASSET_MAX_SEEN_KEY, {});
}

function writeMaxSeen(assetId: number, value: number) {
  const map = readMaxSeenMap();
  map[String(assetId)] = value;
  lsSetJSON(ASSET_MAX_SEEN_KEY, map);
}

const RELEASE_OPEN_KEY = 'release_open_v1';

function readReleaseOpenMap(): Record<string, boolean> {
  return lsGetJSON<Record<string, boolean>>(RELEASE_OPEN_KEY, {});
}

function writeReleaseOpen(releaseId: number, open: boolean) {
  const map = readReleaseOpenMap();
  map[String(releaseId)] = open;
  lsSetJSON(RELEASE_OPEN_KEY, map);
}

const AssetItem = memo(function AssetItem({
  asset,
  onDownloaded,
}: {
  asset: GitHubReleaseAsset;
  onDownloaded?: () => void;
}) {
  const [downloading, setDownloading] = useState(false);

  const [maxSeen, setMaxSeen] = useState(0);

  useEffect(() => {
    if (asset.id == null) return;
    const stored = readMaxSeenMap()[String(asset.id)] ?? 0;
    const apiCount = asset.download_count ?? 0;
    const effective = Math.max(apiCount, stored);
    setMaxSeen(effective);
    if (apiCount > stored) {
      writeMaxSeen(asset.id, apiCount);
    }
  }, [asset.id, asset.download_count]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadWithAuth(asset);

      const stored = readMaxSeenMap()[String(asset.id)] ?? maxSeen;
      const newMax = Math.max(stored, maxSeen) + 1;
      writeMaxSeen(asset.id, newMax);
      setMaxSeen(newMax);
      onDownloaded?.();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex items-center gap-3 px-4 py-3 group hover:bg-secondary/30 transition-colors">
      <FileArchive className="w-4 h-4 text-muted-foreground shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm text-foreground font-mono break-all line-clamp-3">{asset.name}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground mt-0.5">
          <span className="shrink-0">{formatBytes(asset.size)}</span>
          <span className="break-all">{asset.content_type}</span>
          <span className="flex items-center gap-0.5 shrink-0">
            <Download className="w-3 h-3" />
            {maxSeen}
          </span>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="h-8 text-xs shrink-0"
        onClick={handleDownload}
        disabled={downloading}
      >
        {downloading ? (
          <>
            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
            {i18n.t('下载中')}
          </>
        ) : (
          <>
            <Download className="w-3.5 h-3.5 mr-1.5" />
            {i18n.t('下载')}
          </>
        )}
      </Button>
    </div>
  );
});

const ReleaseItem = memo(function ReleaseItem({
  release,
  onDelete,
  canPush,
}: {
  release: GitHubRelease;
  onDelete: (id: number) => void;
  canPush: boolean;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  // 整卡折叠状态按 release id 记忆；无记录时默认收起
  const [cardOpen, setCardOpen] = useState<boolean>(() => readReleaseOpenMap()[String(release.id)] === true);
  const [dlZip, setDlZip] = useState(false);
  const [dlTar, setDlTar] = useState(false);
  const totalSize = release.assets.reduce((sum, a) => sum + a.size, 0);

  const handleCardOpenChange = (value: boolean) => {
    setCardOpen(value);
    writeReleaseOpen(release.id, value);
  };

  return (
    <div className={cn(
      "rounded-xl overflow-hidden transition-colors bg-card border",
      cardOpen ? "border-primary/20" : "border-border"
    )}>
      {/* 头部：版本 + 名称 + 时间/产物（点击整行折叠/展开） */}
      <button
        type="button"
        onClick={() => handleCardOpenChange(!cardOpen)}
        className={cn(
          "w-full flex items-start justify-between gap-3 px-4 pt-3.5 pb-3 hover:bg-secondary/40 transition-colors text-left",
          cardOpen && "bg-background border-b border-border"
        )}
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Tag className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm font-semibold text-foreground font-mono">{release.tag_name}</span>
            {release.name && release.name !== release.tag_name && (
              <span className="text-sm text-muted-foreground break-all">{release.name}</span>
            )}
            {release.draft && <Badge variant="outline" className="text-xs text-muted-foreground border-border">{i18n.t('草稿')}</Badge>}
            {release.prerelease && <Badge className="bg-warning/10 text-warning border-warning/30 text-xs">{i18n.t('预发布')}</Badge>}
          </div>
          <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(release.published_at || release.created_at)}</span>
            <span>{release.assets.length} {i18n.t('个产物 ·')}{formatBytes(totalSize)}</span>
          </div>
        </div>
        <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform mt-1 shrink-0 ${cardOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* 操作行：分享 + 删除（仅有权限者可见删除） */}
      <div className={cn(
        "flex items-center justify-end gap-5 px-4 py-2.5",
        cardOpen ? "bg-background rounded-b-xl" : "border-t border-border/60"
      )}>
        <a
          href={release.html_url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <Share2 className="w-4 h-4" />{i18n.t('分享')}
        </a>
        {canPush && (
          <button
            type="button"
            onClick={() => onDelete(release.id)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-destructive transition-colors"
          >
            <Trash2 className="w-4 h-4" />{i18n.t('删除')}
          </button>
        )}
      </div>

      {cardOpen && (<>
      {/* 发布说明（内嵌可折叠） */}
      {release.body && (
        <div className="border-t border-border/60">
          <button
            type="button"
            onClick={() => setNoteOpen((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span className="text-muted-foreground">{i18n.t('发布说明')}</span>
            <span className="flex items-center gap-1 text-muted-foreground">
              {noteOpen ? i18n.t('收起') : i18n.t('展开')}
              <ChevronDown className={`w-4 h-4 transition-transform ${noteOpen ? 'rotate-180' : ''}`} />
            </span>
          </button>
          {noteOpen && (
            <div className="px-4 pb-3">
              <div className="rounded-lg bg-secondary/40 p-3 text-sm text-foreground leading-relaxed break-words space-y-2
                [&_h1]:text-base [&_h1]:font-semibold [&_h1]:mb-2 [&_h1]:mt-3
                [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mb-1 [&_h2]:mt-3
                [&_h3]:text-sm [&_h3]:font-medium [&_h3]:mb-1 [&_h3]:mt-2
                [&_p]:m-0
                [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1
                [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1
                [&_li]:my-0.5
                [&_a]:text-primary [&_a]:underline
                [&_code]:text-xs [&_code]:bg-secondary/60 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono
                [&_pre]:text-xs [&_pre]:p-2.5 [&_pre]:bg-secondary [&_pre]:rounded-md [&_pre]:my-2 [&_pre]:overflow-x-auto">
                <MarkdownRenderer content={release.body} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* 源码包 */}
      {(release.zipball_url || release.tarball_url) && (
        <div className="flex gap-2 px-4 py-2.5 border-t border-border/60 flex-wrap">
          {release.zipball_url && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={dlZip}
              onClick={async () => {
                setDlZip(true);
                await downloadWithAuth({
                  url: release.zipball_url!,
                  browser_download_url: release.zipball_url!,
                  name: `${release.tag_name}-source.zip`
                });
                setDlZip(false);
              }}
            >
              {dlZip
                ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />{i18n.t('下载中')}</>
                : <><Archive className="w-3 h-3 mr-1.5" />Source code (.zip)</>
              }
            </Button>
          )}
          {release.tarball_url && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={dlTar}
              onClick={async () => {
                setDlTar(true);
                await downloadWithAuth({
                  url: release.tarball_url!,
                  browser_download_url: release.tarball_url!,
                  name: `${release.tag_name}-source.tar.gz`
                });
                setDlTar(false);
              }}
            >
              {dlTar
                ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />{i18n.t('下载中')}</>
                : <><Archive className="w-3 h-3 mr-1.5" />Source code (.tar.gz)</>
              }
            </Button>
          )}
        </div>
      )}

      {/* 产物列表 */}
      <div className="border-t border-border/60 divide-y divide-border/50">
        {release.assets.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">{i18n.t('此版本没有产物文件')}</div>
        ) : (
          release.assets.map((asset) => <AssetItem key={asset.id} asset={asset} />)
        )}
      </div>
      </>)}
    </div>
  );
});

function ArtifactDownloadButton({ art, owner, repo }: { art: GitHubArtifact; owner: string; repo: string }) {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    const token = getToken();
    if (!token) {
      toast.error(i18n.t('请先登录后再下载'));
      return;
    }

    setDownloading(true);
    try {
      const bridge = (window as unknown as {
        AndroidBridge?: { downloadFile?: (u: string, f: string, t: string) => void }
      }).AndroidBridge;
      if (bridge?.downloadFile) {
        logDebug('info', 'download', `开始下载归档: ${art.name}.zip url=${art.archive_download_url}`);
        bridge.downloadFile(art.archive_download_url, `${art.name}.zip`, token);
        toast.success(`开始下载 ${art.name}.zip`);
        return;
      }

      const res = await fetch(art.archive_download_url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
        },
      });

      if (!res.ok) {
        let msg = '';
        try { msg = (await res.text()).slice(0, 200); } catch {}
        toast.error(`下载失败：HTTP ${res.status}${msg ? ` ${msg}` : ''}`);
        return;
      }

      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${art.name}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 10_000);
      toast.success(`开始下载 ${art.name}.zip`);
    } catch (err) {
      const msg = err instanceof Error && err.message.includes('CORS')
        ? i18n.t('跨域下载被拦截，请检查网络后重试')
        : err instanceof Error ? err.message : i18n.t('未知错误');
      toast.error(`下载失败：${msg}`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 text-xs"
      disabled={downloading}
      onClick={handleDownload}
    >
      {downloading
        ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('获取中')}</>
        : <><Download className="w-3.5 h-3.5 mr-1.5" />{i18n.t('下载')}</>
      }
    </Button>
  );
}

export default function ArtifactsPage() {
  const { owner, repo } = useParams<{ owner: string; repo: string }>();
  const { canPush } = useRepoPermissions(owner, repo);
  const navigate = useNavigate();
  const [releases, setReleases] = useState<GitHubRelease[]>([]);
  const [artifacts, setArtifacts] = useState<GitHubArtifact[]>([]);
  const [loadingReleases, setLoadingReleases] = useState(true);
  const [loadingArtifacts, setLoadingArtifacts] = useState(false);
  const [hasMoreReleases, setHasMoreReleases] = useState(false);
  const [releasePage, setReleasePage] = useState(1);
  const [deleteRelTarget, setDeleteRelTarget] = useState<number | null>(null);
  const [deleteArtTarget, setDeleteArtTarget] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tags, setTags] = useState<GitHubTag[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [deleteTagTarget, setDeleteTagTarget] = useState<string | null>(null);
  const [bulkDeleteTagsOpen, setBulkDeleteTagsOpen] = useState(false);
  const [collapsedRuns, setCollapsedRuns] = useState<Set<string>>(new Set());

  const toggleRunCollapse = (runId: string) => {
    setCollapsedRuns((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  };

  const [createOpen, setCreateOpen] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [newName, setNewName] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newDraft, setNewDraft] = useState(false);
  const [newPrerelease, setNewPrerelease] = useState(false);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ name: string; loaded: number; total: number } | null>(null);

  const loadReleases = useCallback(async (page = 1, append = false, force = false) => {
    if (!owner || !repo) return;
    if (force) { clearApiCache(); pageCache.invalidate('releases:'); }
    if (page === 1) setLoadingReleases(true);
    try {
      const data = await getReleases(owner, repo, { per_page: 20, page }, { fresh: force });
      if (append) setReleases((prev) => [...prev, ...data]);
      else setReleases(data);
      setHasMoreReleases(data.length === 20);
      setReleasePage(page);
    } catch (err) {
      toast.error(i18n.t('加载 Release 列表失败'));
      console.error(err);
    } finally {
      setLoadingReleases(false);
    }
  }, [owner, repo]);

  const loadArtifacts = useCallback(async (force = false) => {
    if (!owner || !repo) return;
    setLoadingArtifacts(true);
    try {
      const data = await getRepoArtifacts(owner, repo, { per_page: 30 }, { fresh: force });
      setArtifacts(Array.isArray(data.artifacts) ? data.artifacts : []);
    } catch (err) {
      toast.error(i18n.t('加载 Artifacts 失败'));
      console.error(err);
    } finally {
      setLoadingArtifacts(false);
    }
  }, [owner, repo]);

  const resetCreateForm = () => {
    setNewTag(''); setNewName(''); setNewBody('');
    setNewDraft(false); setNewPrerelease(false);
    setNewFiles([]); setUploadProgress(null);
  };

  const handleCreateRelease = async () => {
    if (!owner || !repo) return;
    const tag = newTag.trim();
    if (!tag) { toast.error(i18n.t('请填写 Tag')); return; }
    setPublishing(true);
    try {

      const release = await createRelease(owner, repo, {
        tag_name: tag,
        name: newName.trim() || tag,
        body: newBody.trim() || undefined,
        draft: newDraft,
        prerelease: newPrerelease,
      });
      toast.success(i18n.t('Release 已创建'));

      // uploads.github.com 不支持 CORS：Android 端走原生分块上传，Web 端保持原有直传
      const bridge = getReleaseUploadBridge();
      const token = bridge ? getToken() : null;
      if (bridge && !token) toast.error(i18n.t('请先登录后再上传'));

      for (const f of newFiles) {
        setUploadProgress({ name: f.name, loaded: 0, total: f.size });
        try {
          if (bridge && token) {
            await uploadLocalFileToRelease({
              bridge,
              file: f,
              token,
              uploadUrl: buildReleaseAssetUploadUrl(owner, repo, release.id, f.name),
              onProgress: (ratio) => {
                setUploadProgress({ name: f.name, loaded: Math.round(ratio * f.size), total: f.size });
              },
            });
          } else {
            await uploadReleaseAsset(owner, repo, release.id, f, (loaded, total) => {
              setUploadProgress({ name: f.name, loaded, total });
            });
          }
        } catch (e) {
          toast.error(`${f.name}: ${e instanceof Error ? e.message : '上传失败'}`);
        }
      }
      setUploadProgress(null);

      setCreateOpen(false);
      loadReleases(1);
      toast.success(i18n.t('发布完成'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : i18n.t('发布失败'));
    } finally {
      setPublishing(false);
    }
  };

  // 原生分块上传在落盘结束后才真正 POST 到 GitHub，结果通过事件回传
  useEffect(() => {
    const handleResult = (event: Event) => {
      const detail = (event as CustomEvent<ReleaseUploadResultDetail>).detail;
      if (!detail) return;
      if (detail.success) {
        toast.success(`${i18n.t('已上传到 Release：')}${detail.assetName}`);
        if (owner && repo) clearApiCache();
        loadReleases(1, false, true);
      } else {
        toast.error(`${i18n.t('上传失败：')}${detail.message}`);
      }
    };
    window.addEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
    return () => window.removeEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
  }, [loadReleases, owner, repo]);

  useEffect(() => {

  window.scrollTo(0, 0);
  loadReleases(1);
}, [loadReleases]);

  const loadTags = useCallback(async (force = false) => {
    if (!owner || !repo) return;
    setLoadingTags(true);
    try {

      let data: GitHubTag[] = [];
      try {
        data = await gqlGetTags(owner, repo, 100) as unknown as GitHubTag[];
      } catch {
        data = await getTags(owner, repo, { per_page: 100 }, { fresh: force });
      }
      setTags(data);
      setSelectedTags(new Set());
    } catch (err) {
      toast.error(i18n.t('加载 Tags 失败'));
      console.error(err);
    } finally {
      setLoadingTags(false);
    }
  }, [owner, repo]);

  const toggleTagSelect = (name: string) => {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const deletableTags = tags.filter((t) => !releases.some((r) => r.tag_name === t.name));

  const toggleAllTags = () => {
    const allSelected = deletableTags.length > 0 && deletableTags.every((t) => selectedTags.has(t.name));
    if (allSelected) {
      setSelectedTags(new Set());
    } else {
      setSelectedTags(new Set(deletableTags.map((t) => t.name)));
    }
  };

  const handleDeleteTag = async () => {
    if (!deleteTagTarget || !owner || !repo) return;
    setDeleting(true);
    try {
      await deleteTag(owner, repo, deleteTagTarget);
      setTags((prev) => prev.filter((t) => t.name !== deleteTagTarget));
      toast.success(i18n.t('Tag 已删除'));
      setDeleteTagTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkDeleteTags = async () => {
    if (!owner || !repo || selectedTags.size === 0) return;
    setDeleting(true);
    let success = 0;
    let failed = 0;
    let skipped = 0;
    const namesToDelete = Array.from(selectedTags);
    for (const tagName of namesToDelete) {
      const hasRelease = releases.some((r) => r.tag_name === tagName);
      if (hasRelease) {
        skipped++;
        continue;
      }
      try {
        await deleteTag(owner, repo, tagName);
        success++;
        setTags((prev) => prev.filter((t) => t.name !== tagName));
      } catch {
        failed++;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    setDeleting(false);
    setBulkDeleteTagsOpen(false);
    setSelectedTags(new Set());
    if (skipped > 0) {
      toast.warning(
        `${i18n.t('已删除')} ${success} ${i18n.t('个')}` +
        (failed > 0 ? `，${i18n.t('失败')} ${failed}` : '') +
        `，${i18n.t('跳过')} ${skipped} ${i18n.t('个（有 Release）')}`
      );
    } else if (failed === 0) {
      toast.success(i18n.t('已删除') + ` ${success} ${i18n.t('个 Tag')}`);
    } else {
      toast.warning(i18n.t('已删除') + ` ${success}/${namesToDelete.length}`);
    }
  };

  const handleDeleteRelease = async () => {
    if (!deleteRelTarget || !owner || !repo) return;
    setDeleting(true);
    try {
      await deleteRelease(owner, repo, deleteRelTarget);
      setReleases((prev) => prev.filter((r) => r.id !== deleteRelTarget));
      toast.success(i18n.t('Release 已删除'));
      setDeleteRelTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteArtifact = async () => {
    if (!deleteArtTarget || !owner || !repo) return;
    setDeleting(true);
    try {
      await deleteArtifact(owner, repo, deleteArtTarget);
      setArtifacts((prev) => prev.filter((a) => a.id !== deleteArtTarget));
      toast.success(i18n.t('Artifact 已删除'));
      setDeleteArtTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <PullToRefresh onRefresh={async () => { await Promise.all([loadReleases(1, false, true), loadArtifacts(true), loadTags(true)]); }}>
    <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center gap-2 text-sm text-muted-foreground flex-wrap">
        <button type="button" className="hover:text-accent" onClick={() => navigate('/repos')}>{i18n.t('仓库')}</button>
        <ChevronRight className="w-3 h-3" />
        <button type="button" className="hover:text-accent" onClick={() => navigate(`/repos/${owner}/${repo}`)}>{owner}/{repo}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('产物')}</span>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap min-h-8">
        <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
          <Package className="w-5 h-5 text-primary" />
          {i18n.t('仓库产物')}
        </h1>
        {canPush && (
          <Button size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90 h-8" onClick={() => { resetCreateForm(); setCreateOpen(true); }}>
            <Plus className="w-3.5 h-3.5 mr-1" />{i18n.t('发布新版本')}
          </Button>
        )}
      </div>

      <Tabs defaultValue="releases">
        <TabsList className="bg-secondary border border-border">
          <TabsTrigger value="releases" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground gap-1.5">
            <Tag className="w-3.5 h-3.5" />Releases
          </TabsTrigger>
          <TabsTrigger value="tags" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground gap-1.5"
            onClick={() => { if (tags.length === 0) loadTags(); }}>
            <Tags className="w-3.5 h-3.5" />Tags
          </TabsTrigger>
          <TabsTrigger value="artifacts" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground gap-1.5"
            onClick={() => { if (artifacts.length === 0) loadArtifacts(); }}>
            <Zap className="w-3.5 h-3.5" />Artifacts
          </TabsTrigger>
        </TabsList>

        <TabsContent value="releases" className="mt-4">
          <div className="flex flex-col gap-3">
            {loadingReleases ? (
              <div className="flex flex-col gap-3">
                {[1,2,3].map(i => (
                  <div key={i} className="bg-card border border-border rounded-xl overflow-hidden">
                    <div className="px-4 pt-3.5 pb-3 flex items-start justify-between gap-3">
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-4 w-1/3 bg-muted" />
                        <Skeleton className="h-3 w-1/4 bg-muted" />
                      </div>
                      <Skeleton className="w-4 h-4 bg-muted rounded shrink-0 mt-1" />
                    </div>
                    <div className="flex items-center justify-end gap-5 px-4 py-2.5 border-t border-border/60">
                      <Skeleton className="h-3 w-16 bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : releases.length === 0 ? (
              <div className="py-16 text-center">
                <Tag className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                <p className="text-foreground font-medium">{i18n.t('暂无 Release')}</p>
                <p className="text-sm text-muted-foreground mt-1">{i18n.t('创建 Release 后可在此查看和下载产物')}</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {releases.map((rel) => (
                  <ReleaseItem key={rel.id} release={rel} onDelete={setDeleteRelTarget} canPush={canPush} />
                ))}
              </div>
            )}
          </div>
          {hasMoreReleases && !loadingReleases && (
            <Button variant="ghost" className="w-full mt-3 border border-border text-muted-foreground hover:bg-secondary" onClick={() => loadReleases(releasePage + 1, true)}>
              {i18n.t('加载更多')}</Button>
          )}
        </TabsContent>

        <TabsContent value="tags" className="mt-4">
          {tags.length > 0 && (
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <Button variant="ghost" size="sm" className="h-8 border border-border text-muted-foreground hover:bg-secondary" onClick={toggleAllTags}>
                <CheckSquare className="w-3.5 h-3.5 mr-1.5" />
                {selectedTags.size === deletableTags.length ? i18n.t('取消全选') : i18n.t('全选')}
              </Button>
              {selectedTags.size > 0 && (
                <>
                  <span className="text-xs text-muted-foreground">{i18n.t('已选')} {selectedTags.size} {i18n.t('项')}</span>
                  {canPush && (
                    <Button variant="ghost" size="sm" className="h-8 border border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => setBulkDeleteTagsOpen(true)}>
                      <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                      {i18n.t('批量删除')}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          <div className="flex flex-col gap-3">
            {loadingTags ? (
              <div className="flex flex-col gap-3">
                {[1,2,3].map(i => (
                  <div key={i} className="bg-card border border-border rounded-xl px-4 py-3 flex gap-3 items-center">
                    <Skeleton className="w-4 h-4 rounded bg-muted shrink-0" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-4 w-1/3 bg-muted" />
                      <Skeleton className="h-3 w-1/4 bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : tags.length === 0 ? (
              <div className="py-16 text-center">
                <Tags className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                <p className="text-foreground font-medium">{i18n.t('暂无 Tag')}</p>
                <p className="text-sm text-muted-foreground mt-1">{i18n.t('推送带 tag 的提交后此处会显示')}</p>
              </div>
            ) : (() => {
              const sortedTags = [...tags].sort((a, b) => {
                const ra = releases.find((r) => r.tag_name === a.name);
                const rb = releases.find((r) => r.tag_name === b.name);
                if (!!ra !== !!rb) return ra ? -1 : 1;
                if (ra && rb) {
                  return new Date(rb.published_at || rb.created_at).getTime()
                    - new Date(ra.published_at || ra.created_at).getTime();
                }
                return a.name.localeCompare(b.name);
              });
              return sortedTags.map((tag) => {
                const linkedRelease = releases.find((r) => r.tag_name === tag.name);
                const checked = selectedTags.has(tag.name);
                return (
                  <div key={tag.name} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center gap-3 hover:bg-secondary/30 transition-colors">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleTagSelect(tag.name)}
                      disabled={!!linkedRelease}
                      className="shrink-0"
                      title={linkedRelease ? i18n.t('有 Release 的 Tag 不支持批量删除，请先在 Releases 中删除对应 Release') : undefined}
                    />
                    {linkedRelease
                      ? <Tag className="w-4 h-4 text-primary shrink-0" />
                      : <Tags className="w-4 h-4 text-muted-foreground shrink-0" />}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-foreground font-mono truncate" title={tag.name}>{tag.name}</span>
                        {linkedRelease ? (
                          <Badge variant="outline" className="text-xs border-primary/40 text-primary shrink-0">{i18n.t('有 Release')}</Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs border-border text-muted-foreground shrink-0">{i18n.t('无 Release')}</Badge>
                        )}
                        {linkedRelease?.prerelease && (
                          <Badge className="bg-warning/10 text-warning border-warning/30 text-xs shrink-0">{i18n.t('预发布')}</Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5 flex-wrap">
                        <code className="font-mono">{tag.commit.sha.substring(0, 7)}</code>
                        {linkedRelease && (
                          <>
                            <span>·</span>
                            <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(linkedRelease.published_at || linkedRelease.created_at)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    {canPush && (
                      <Button variant="ghost" size="icon" className="w-7 h-7 shrink-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10" onClick={() => setDeleteTagTarget(tag.name)} title={i18n.t('删除 Tag')}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        </TabsContent>

        <TabsContent value="artifacts" className="mt-4">
          {artifacts.length > 0 ? (
            <div className="space-y-3">
              {(() => {

                const grouped = artifacts.reduce((acc, art) => {
                  const runId = String(art.workflow_run?.id || art.id);
                  if (!acc[runId]) {
                    acc[runId] = {
                      runId,
                      branch: art.workflow_run?.head_branch || '未知',
                      sha: art.workflow_run?.head_sha || '',
                      event: art.workflow_run?.event || '',
                      created_at: art.created_at,
                      items: []
                    };
                  }
                  acc[runId].items.push(art);
                  return acc;
                }, {} as Record<string, { runId: string; branch: string; sha: string; event: string; created_at: string; items: GitHubArtifact[] }>);

                const sortedRuns = Object.values(grouped).sort((a, b) =>
                  new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                );

                return sortedRuns.map((run) => {
                  const collapsed = collapsedRuns.has(run.runId);
                  return (
                    <div key={run.runId} className="bg-card border border-border rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleRunCollapse(run.runId)}
                        className="w-full px-4 py-2.5 bg-secondary/30 border-b border-border flex items-center justify-between gap-2 flex-wrap hover:bg-secondary/50 transition-colors"
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold text-foreground min-w-0">
                          <GitBranch className="w-4 h-4 text-muted-foreground shrink-0" />
                          <span className="truncate">{run.branch}</span>
                          {run.sha && (
                            <code className="text-[10px] bg-secondary/50 border border-border px-1.5 py-0.5 rounded font-mono text-muted-foreground shrink-0">
                              {run.sha.substring(0, 7)}
                            </code>
                          )}
                          {run.event && (
                            <Badge variant="outline" className="text-[10px] text-muted-foreground border-border shrink-0">{run.event}</Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                          <Clock className="w-3.5 h-3.5" />
                          {formatRelativeTime(run.created_at)}
                          <ChevronDown className={`w-4 h-4 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
                        </div>
                      </button>

                      {!collapsed && (
                        <div className="divide-y divide-border">
                          {run.items.map((art) => {
                            const kind = artifactKind(art.name);
                            return (
                              <div key={art.id} className={`flex items-center gap-3 px-4 py-3 group hover:bg-secondary/30 transition-colors ${art.expired ? 'opacity-50' : ''}`}>
                                <FileArchive className="w-4 h-4 text-muted-foreground shrink-0" />
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-sm font-mono text-foreground truncate" title={art.name}>{art.name}</span>
                                    {kind && <Badge variant="outline" className="text-[10px] text-muted-foreground border-border shrink-0">{kind}</Badge>}
                                    {art.expired && <Badge variant="outline" className="text-[10px] h-4 text-muted-foreground border-border">{i18n.t('已过期')}</Badge>}
                                  </div>
                                  <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground flex-wrap">
                                    <span>{formatBytes(art.size_in_bytes)}</span>
                                    {art.expires_at && !art.expired && (
                                      <span>{i18n.t('过期：')}{formatRelativeTime(art.expires_at)}</span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex gap-1 shrink-0">
                                  {!art.expired && (
                                    <ArtifactDownloadButton art={art} owner={owner ?? ''} repo={repo ?? ''} />
                                  )}
                                  {canPush && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="w-8 h-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                      onClick={() => setDeleteArtTarget(art.id)}
                                      title={i18n.t('删除')}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground border border-border rounded-xl bg-card">
              <FileArchive className="w-10 h-10 mx-auto mb-3 opacity-20" />
              <p>{i18n.t('暂无构建产物')}</p>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <AlertDialog open={!!deleteRelTarget} onOpenChange={() => setDeleteRelTarget(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('确认删除 Release')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">{i18n.t('此操作不可撤销，该 Release 及所有关联产物文件将被永久删除。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0">
            <AlertDialogCancel className="min-w-[80px] px-4 border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction className="min-w-[100px] px-6 bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleDeleteRelease} disabled={deleting}>
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteArtTarget} onOpenChange={() => setDeleteArtTarget(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('确认删除 Artifact')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">{i18n.t('此操作不可撤销，该 Artifact 文件将被永久删除。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0">
            <AlertDialogCancel className="min-w-[80px] px-4 border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction className="min-w-[100px] px-6 bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleDeleteArtifact} disabled={deleting}>
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTagTarget} onOpenChange={() => setDeleteTagTarget(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('确认删除 Tag')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {i18n.t('删除 Tag 后，如果它关联了 Release，该 Release 会变为无 Tag 状态。此操作不可撤销。')}
              <code className="block mt-2 font-mono text-foreground bg-secondary px-2 py-1.5 rounded text-xs break-all">
                {deleteTagTarget}
              </code>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0">
            <AlertDialogCancel className="min-w-[80px] px-4 border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              className="min-w-[100px] px-6 bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleDeleteTag}
              disabled={deleting}
            >
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={bulkDeleteTagsOpen} onOpenChange={setBulkDeleteTagsOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('批量删除 Tag')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {i18n.t('将删除选中的')} <span className="text-foreground font-semibold">{selectedTags.size}</span> {i18n.t('个 Tag。如果它们关联了 Release，相关 Release 会变为无 Tag 状态。此操作不可撤销。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0">
            <AlertDialogCancel className="min-w-[80px] px-4 border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              className="min-w-[100px] px-6 bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleBulkDeleteTags}
              disabled={deleting}
            >
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>

      <Dialog open={createOpen} onOpenChange={(v) => { if (!publishing) setCreateOpen(v); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border max-h-[85vh] max-h-[85dvh] flex flex-col p-0 gap-0"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          <DialogHeader className="px-6 pt-5 pb-3 border-b border-border shrink-0">
            <DialogTitle className="text-foreground flex items-center gap-2">
              <Tag className="w-4 h-4 text-primary" />{i18n.t('发布新版本')}
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 min-h-0 overscroll-contain [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            <div className="space-y-1">
              <Label className="text-sm font-normal text-foreground">{i18n.t('Tag *')}</Label>
              <Input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="v1.0.0" className="bg-secondary border-border text-foreground placeholder:text-muted-foreground font-mono" disabled={publishing} />
              <p className="text-xs text-muted-foreground">{i18n.t('如果 tag 不存在，会基于默认分支自动创建')}</p>
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-normal text-foreground">{i18n.t('标题')}</Label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={newTag || 'v1.0.0'} className="bg-secondary border-border text-foreground placeholder:text-muted-foreground" disabled={publishing} />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-normal text-foreground">{i18n.t('说明（支持 Markdown）')}</Label>
              <Textarea value={newBody} onChange={(e) => setNewBody(e.target.value)} placeholder={'## 更新内容\n\n- 修复 xxx\n- 新增 yyy'} rows={5} className="bg-secondary border-border text-foreground placeholder:text-muted-foreground resize-none font-mono text-xs" disabled={publishing} />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="pre" className="text-sm font-normal text-foreground cursor-pointer">{i18n.t('预发布 (Pre-release)')}</Label>
              <Switch id="pre" checked={newPrerelease} onCheckedChange={setNewPrerelease} disabled={publishing} />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="draft" className="text-sm font-normal text-foreground cursor-pointer">{i18n.t('保存为草稿')}</Label>
              <Switch id="draft" checked={newDraft} onCheckedChange={setNewDraft} disabled={publishing} />
            </div>

            <div className="space-y-2 pt-2 border-t border-border">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-normal text-foreground">{i18n.t('附件')}</Label>
                <label className={`text-xs px-2 py-1 rounded border border-border cursor-pointer hover:bg-secondary ${publishing ? 'opacity-50 pointer-events-none' : ''}`}>
                  <input type="file" multiple className="hidden" onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    setNewFiles((prev) => [...prev, ...files]);
                    e.target.value = '';
                  }} disabled={publishing} />
                  <Plus className="w-3 h-3 inline mr-1" />{i18n.t('选择文件')}
                </label>
              </div>
              {newFiles.length === 0 ? (
                <p className="text-xs text-muted-foreground">{i18n.t('支持 .apk / .zip / .tar.gz 等，单文件上限 2GB')}</p>
              ) : (
                <div className="space-y-1.5">
                  {newFiles.map((f, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs bg-secondary rounded px-2 py-1.5">
                      <span className="flex-1 truncate font-mono">{f.name}</span>
                      <span className="text-muted-foreground shrink-0">{formatBytes(f.size)}</span>
                      {!publishing && (
                        <button type="button" className="text-destructive hover:bg-destructive/10 rounded p-0.5" onClick={() => setNewFiles((prev) => prev.filter((_, idx) => idx !== i))}>
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {uploadProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="truncate font-mono">{uploadProgress.name}</span>
                    <span>{uploadProgress.total > 0 ? Math.round(uploadProgress.loaded * 100 / uploadProgress.total) : 0}%</span>
                  </div>
                  <div className="h-1 bg-secondary rounded overflow-hidden">
                    <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress.total > 0 ? (uploadProgress.loaded * 100 / uploadProgress.total) : 0}%` }} />
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0 shrink-0" >
            <Button variant="outline" className="min-w-[80px] px-4 border-border" onClick={() => setCreateOpen(false)} disabled={publishing}>{i18n.t('取消')}</Button>
            <Button className="min-w-[100px] px-6 bg-primary text-primary-foreground hover:bg-primary/90" onClick={handleCreateRelease} disabled={publishing || !newTag.trim()}>
              {publishing ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('发布中...')}</> : i18n.t('发布')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

</PullToRefresh>
  );
}
