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
            I read <code>src/routes/admin.ts</code>. The role check on line 31 only runs for GET requests, and this handler also
            accepts POST, so writes skip it. The finding stands.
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

function Linters() {
  return (
    <div className={styles.toolDemo}>
      <p className={styles.chipHeading}>Security · {SECURITY_LINTERS.length}</p>
      <ul className={styles.chips} aria-label="Security tools">
        {SECURITY_LINTERS.map((name, i) => <li key={name} className={styles.chipSecurity} style={{ '--i': i } as CSSProperties}>{name}</li>)}
      </ul>
      <p className={styles.chipHeading}>Code quality · {QUALITY_LINTERS.length}</p>
      <ul className={styles.chips} aria-label="Code quality tools">
        {QUALITY_LINTERS.map((name, i) => <li key={name} className={styles.chip} style={{ '--i': SECURITY_LINTERS.length + i } as CSSProperties}>{name}</li>)}
      </ul>
    </div>
  );
}

const TOOLS = [
  {
    id: 'reads-code',
    title: 'Reads your code, not just the diff',
    benefit: 'Fewer guesses about code it could not see.',
    text: `Before it decides, ${BRAND_NAME} finds, searches and reads the files a change depends on: callers, base classes, configuration. It reads at the exact commit under review, read-only and within fixed limits, and each review says when it could not read everything.`,
    off: 'context:\n  enabled: false',
    demo: <FileReading />,
  },
  {
    id: 'chat',
    title: `Ask ${BRAND_NAME} in the pull request`,
    benefit: 'Get an answer where the discussion already is.',
    text: `Mention @pullpilot in a pull request comment, or reply with a question under one of its findings. It can explain a finding, re-check it against more of your code, answer a question about the change, or record that a finding was wrong. It answers the PR author and people with write access, within daily limits.`,
    off: 'chat: false',
    demo: <Chat />,
  },
  {
    id: 'learns',
    title: 'Learns what your team finds useful',
    benefit: 'See which rules help and which are noise.',
    text: `${BRAND_NAME} notes 👍 and 👎 on its comments, resolved threads, replies like “fixed” or “not a bug”, and whether a later commit changed the flagged lines. Your History page shows this for each rule and suggests switching off noisy ones; nothing is switched off without you. Negative feedback never hides a security finding.`,
    off: 'pr_feedback: false',
    demo: <Feedback />,
  },
  {
    id: 'linters',
    title: `${LINTER_COUNT} linters and security scanners`,
    benefit: 'Proven tools alongside the AI review.',
    text: `${BRAND_NAME} runs the tools that match the files you changed and reports what they find on changed lines. They run in an isolated container with no network access, and your repository’s own tool configs are never executed. A tool that could not run is reported as skipped, never as a clean pass.`,
    off: 'linters:\n  disabled: ["pylint", "typos"]',
    demo: <Linters />,
  },
];

export function ReviewToolsSection() {
  return (
    <section id="review-tools" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <h2 className={styles.title}>What {BRAND_NAME} does on every pull request</h2>
          <p className={styles.subtitle}>
            Once the GitHub App is installed, these run on each pull request. All four are on by default, and each can be switched off for a repository in <code>.aipr.yml</code>.
          </p>
        </div>
        <div className={styles.toolGrid}>
          {TOOLS.map((tool, index) => (
            <article key={tool.id} id={`tool-${tool.id}`} className={styles.toolCard}>
              <div className={styles.toolHead}>
                <span className={styles.stepNum}>{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <h3 className={styles.toolTitle}>{tool.title}</h3>
                  <p className={styles.toolBenefit}>{tool.benefit}</p>
                </div>
              </div>
              <p className={styles.cardText}>{tool.text}</p>
              {tool.demo}
              <div className={styles.toolOff}>
                <p className={styles.codeLabel}>Turn off in .aipr.yml</p>
                <pre className={styles.codeBlock}>{tool.off}</pre>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
