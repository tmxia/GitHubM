import type { GitHubNotification } from '@/types/types';

/**
 * 通知卡片落地路径：一律返回本软件内路由，不跳外部 GitHub 页面。
 * 无法解析出可信仓库时退回通知列表。
 */
export function notificationDestination({ repository, subject }: GitHubNotification): string {
  const repoParts = repository.full_name.split('/');
  if (repoParts.length !== 2 || repoParts.some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) {
    return '/notifications';
  }

  const repo = '/' + repoParts.map(encodeURIComponent).join('/');
  const appPath = '/repos' + repo;
  let resource = '';
  if (subject.url) {
    try {
      const url = new URL(subject.url);
      const prefix = url.origin === 'https://api.github.com' ? appPath : url.origin === 'https://github.com' ? repo : '';
      if (prefix && url.pathname.toLowerCase().startsWith(prefix.toLowerCase() + '/')) {
        resource = url.pathname.slice(prefix.length);
      }
    } catch { /* A missing or malformed subject URL falls back to its repository section. */ }
  }

  switch (subject.type) {
    case 'Issue':
    case 'PullRequest': {
      const section = subject.type === 'Issue' ? 'issues' : 'pulls';
      const number = resource.match(/^\/(?:issues|pulls|pull)\/(\d+)\/?$/)?.[1];
      return appPath + '/' + section + (number ? '/' + number : '');
    }
    case 'Commit': {
      const sha = resource.match(/^\/commits?\/([0-9a-f]{7,64})\/?$/i)?.[1];
      return appPath + '/commits' + (sha ? '/' + sha : '');
    }
    case 'CheckSuite':
    case 'WorkflowRun': {
      const runId = resource.match(/^\/actions\/runs\/(\d+)\/?$/)?.[1];
      return appPath + '/actions' + (runId ? '/runs/' + runId : '');
    }
    case 'Release':
      // 仓库产物/发布页在本软件内承接，不再跳外部 releases。
      return appPath + '/artifacts';
    case 'Discussion':
      // 内页讨论为列表视图，无单条详情路由，落地讨论列表。
      return appPath + '/discussions';
    case 'RepositoryVulnerabilityAlert':
    case 'RepositoryAdvisory':
    case 'RepositoryDependabotAlertsThread':
      // 暂无内建安全页，退回仓库详情。
      return appPath;
    default:
      return appPath;
  }
}
