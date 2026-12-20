// @ts-check
import {themes as prismThemes} from 'prism-react-renderer';

/**
 * GitHub Pages 배포 시 저장소 이름에 맞춰 자동으로 url / baseUrl을 결정합니다.
 * - GitHub Actions 환경에서는 GITHUB_REPOSITORY (owner/repo)를 자동 감지합니다.
 * - 로컬 빌드/미리보기에서는 기본값(url: https://example.github.io, baseUrl: /)을 사용합니다.
 */
const githubRepo = process.env.GITHUB_REPOSITORY || '';
const [owner, repo] = githubRepo.split('/');
const isGitHubActions = Boolean(owner && repo);

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'BookToVideo Docs',
  tagline: '도서 스캔 → OCR → 대본 → 삽화 → 유튜브 영상 제작 파이프라인 문서',
  url: isGitHubActions ? `https://${owner}.github.io` : 'https://example.github.io',
  baseUrl: isGitHubActions ? `/${repo}/docs/` : '/',
  organizationName: owner || 'your-github-username',
  projectName: repo || 'BookToVideo',
  trailingSlash: false,

  onBrokenLinks: 'throw',
  onBrokenMarkdownLinks: 'warn',

  i18n: {
    defaultLocale: 'ko',
    locales: ['ko'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.js',
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      navbar: {
        title: 'BookToVideo',
        items: [
          {
            href: isGitHubActions ? `https://${owner}.github.io/${repo}/` : 'http://127.0.0.1:3456/',
            label: '웹 스튜디오',
            position: 'left',
          },
          {
            type: 'docSidebar',
            sidebarId: 'docsSidebar',
            position: 'left',
            label: '문서',
          },
          {
            to: '/project-rules',
            label: '운영 규칙',
            position: 'left',
          },
          {
            to: '/scripts/sonagi-full-script',
            label: '대본',
            position: 'left',
          },
          {
            to: '/plans/sonagi-8to10min-plan',
            label: '기획안',
            position: 'left',
          },
          {
            href: isGitHubActions
              ? `https://github.com/${owner}/${repo}`
              : 'https://github.com',
            label: 'GitHub',
            position: 'right',
          },
        ],
      },
      footer: {
        style: 'dark',
        links: [
          {
            title: '가이드',
            items: [
              {label: '소개', to: '/'},
              {label: '운영 규칙 & 아키텍처', to: '/project-rules'},
              {label: 'OCR 텍스트 인덱스', to: '/ocr-index'},
            ],
          },
          {
            title: '작품 대본',
            items: [
              {label: '「소나기」 본편 대본', to: '/scripts/sonagi-full-script'},
              {label: '「흥부전」 본편 대본', to: '/scripts/heungbu-full-script'},
            ],
          },
          {
            title: '8~10분 기획안',
            items: [
              {label: '「소나기」 설계도', to: '/plans/sonagi-8to10min-plan'},
              {label: '「흥부전」 블루프린트', to: '/plans/heungbu-8to10min-plan'},
            ],
          },
        ],
        copyright: `Copyright © ${new Date().getFullYear()} BookToVideo. Built with Docusaurus.`,
      },
      prism: {
        theme: prismThemes.github,
        darkTheme: prismThemes.dracula,
      },
      docs: {
        sidebar: {
          hideable: true,
        },
      },
    }),
};

export default config;
