// @ts-check

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  docsSidebar: [
    {
      type: 'doc',
      id: 'intro',
      label: '시작하기',
    },
    {
      type: 'category',
      label: '운영 규칙 & 파이프라인',
      collapsed: false,
      items: [
        'project-rules',
        'animated-drama-pipeline',
        'animated-motion-api-guide',
        'yadam-style-guide',
        'ocr-index',
      ],
    },
    {
      type: 'category',
      label: '유튜브 녹음용 대본',
      collapsed: false,
      items: [
        'scripts/sonagi-dialogue-script',
        'scripts/sonagi-full-script',
        'scripts/heungbu-full-script',
      ],
    },
    {
      type: 'category',
      label: '8~10분 확장 기획안',
      collapsed: false,
      items: [
        'plans/sonagi-8to10min-plan',
        'plans/heungbu-8to10min-plan',
      ],
    },
  ],
};

export default sidebars;
