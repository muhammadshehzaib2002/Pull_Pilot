import type { CSSProperties } from 'react';
import { BRAND_NAME } from '../config/brand';
import { LINTER_COUNT, QUALITY_LINTERS, SECURITY_LINTERS } from '../config/review-tools';
import styles from './landing.module.css';

const NOTE = 'Illustration · not a real pull request';

function FileReading() {
  const steps = [
    ['search_code', '"isAdmin"', '3 matches'],
    ['read_file', 'src/routes/admin.ts', 'lines 20–64'],
    ['read_file', 'src/auth/roles.ts', 'lines 1–40'],
  ];
  return (
    <figure className={styles.toolDemo} aria-label="Example of the reviewer reading files">
      <ol className={styles.trail}>
        {steps.map(([tool, target, result]) => (
          <li key={target} className={styles.trailStep}>
            <span className={styles.trailTool}>{tool}</span>
            <span className={styles.trailTarget}>{target}</span>
            <span className={styles.trailResult}>{result}</span>
          </li>
        ))}
      </ol>
      <p className={styles.trailOutcome}>Finding checked against <code>src/routes/admin.ts:31</code> before it was posted</p>
      <figcaption className={styles.demoNote}>{NOTE}</figcaption>
    </figure>
  );
}

function Chat() {
  return (
    <figure className={styles.toolDemo} aria-label="Example of asking Pull Pilot in a pull request comment">
      <div className={styles.chatThread}>
        <div className={styles.chatMessage}>
          <span className={styles.chatAvatar} aria-hidden="true">DV</span>
          <p className={styles.chatBubble}><strong>@pullpilot</strong> why is this a problem? The router already checks the role.</p>
        </div>
        <div className={styles.chatMessage}>
          <span className={`${styles.chatAvatar} ${styles.chatAvatarBot}`} aria-hidden="true">PP</span>
          <p className={`${styles.chatBubble} ${styles.chatBubbleBot}`}>
            I read <code>src/routes/admin.ts</code>. The role check only runs for GET, so POST skips it. The finding stands.
          </p>
        </div>
      </div>
      <figcaption className={styles.demoNote}>{NOTE}</figcaption>
    </figure>
  );
}

function Feedback() {
  const rows = [
    { rule: 'Missing await on a query', up: 12, down: 1, fixed: '83%' },
    { rule: 'Unchecked redirect target', up: 7, down: 0, fixed: '71%', security: true },
    { rule: 'Naming style', up: 1, down: 9, fixed: '8%', noisy: true },
  ];
  return (
    <figure className={styles.toolDemo} aria-label="Example of per-rule feedback on the History page">
      <table className={styles.feedbackTable}>
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col"><span aria-hidden="true">👍</span><span className={styles.srOnly}>Thumbs up</span></th>
            <th scope="col"><span aria-hidden="true">👎</span><span className={styles.srOnly}>Thumbs down</span></th>
            <th scope="col">Lines fixed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.rule}>
              <td>
                {row.rule}
                {row.security && <span className={styles.tagSecurity}>security</span>}
                {row.noisy && <span className={styles.tagNoisy}>noisy · consider turning off</span>}
              </td>
              <td>{row.up}</td>
              <td>{row.down}</td>
              <td>{row.fixed}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption className={styles.demoNote}>{NOTE}</figcaption>
    </figure>
  );
}

/** The best-known names; the rest are counted. */
const FEATURED_SECURITY = ['Gitleaks', 'TruffleHog', 'Bandit', 'Gosec', 'Checkov', 'Trivy (config)'] as const;
const FEATURED_QUALITY = ['ESLint', 'Ruff', 'ShellCheck', 'Hadolint', 'RuboCop', 'PHPStan'] as const;

function Linters() {
  const more = LINTER_COUNT - FEATURED_SECURITY.length - FEATURED_QUALITY.length;
  return (
    <div className={styles.toolDemo}>
      <ul className={styles.chips} aria-label={`${SECURITY_LINTERS.length} security and ${QUALITY_LINTERS.length} code quality tools, including`}>
        {FEATURED_SECURITY.map((name, i) => <li key={name} className={styles.chipSecurity} style={{ '--i': i } as CSSProperties}>{name}</li>)}
        {FEATURED_QUALITY.map((name, i) => <li key={name} className={styles.chip} style={{ '--i': FEATURED_SECURITY.length + i } as CSSProperties}>{name}</li>)}
        <li className={styles.chipMore} style={{ '--i': FEATURED_SECURITY.length + FEATURED_QUALITY.length } as CSSProperties}>+{more} more</li>
      </ul>
    </div>
  );
}

const TOOLS = [
  { id: 'reads-code', title: 'Reads your code, not just the diff', text: 'Searches and reads the files a change depends on before it decides.', demo: <FileReading /> },
  { id: 'chat', title: 'Answers questions in the pull request', text: 'Mention @pullpilot to explain a finding, re-check it, or mark it wrong.', demo: <Chat /> },
  { id: 'learns', title: 'Learns what your team finds useful', text: 'Your 👍, 👎 and fixes show which rules help. Security findings are never hidden.', demo: <Feedback /> },
  { id: 'linters', title: `${LINTER_COUNT} linters and security scanners`, text: 'Runs the tools that match your files, isolated and offline, next to the AI review.', demo: <Linters /> },
];

export function ReviewToolsSection() {
  return (
    <section id="review-tools" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <h2 className={styles.title}>What {BRAND_NAME} does</h2>
          <p className={styles.subtitle}>On every pull request. Switch any of it off in <code>.aipr.yml</code>.</p>
        </div>
        <div className={styles.toolGrid}>
          {TOOLS.map((tool, index) => (
            <article key={tool.id} id={`tool-${tool.id}`} className={styles.toolCard}>
              <div className={styles.toolHead}>
                <span className={styles.stepNum}>{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <h3 className={styles.toolTitle}>{tool.title}</h3>
                  <p className={styles.cardText}>{tool.text}</p>
                </div>
              </div>
              {tool.demo}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
