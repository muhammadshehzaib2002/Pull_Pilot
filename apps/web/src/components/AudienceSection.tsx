'use client';

import { useRef } from 'react';
import type { MouseEvent } from 'react';
import { User, Users, Server } from 'lucide-react';
import styles from './landing.module.css';

const AUDIENCES = [
  {
    icon: User,
    title: 'Solo developers',
    text: 'Get review comments on your own pull requests. The Free plan covers unlimited public repositories and 50 private reviews a month.',
  },
  {
    icon: Users,
    title: 'Engineering teams',
    text: 'Share GitHub App repository access, repository rules and a review history with finding feedback.',
  },
  {
    icon: Server,
    title: 'Self-hosters',
    text: 'Run the AGPL source on your own infrastructure and point reviews at an Ollama server you operate.',
  },
];

export function AudienceSection() {
  const cards = useRef<(HTMLDivElement | null)[]>([]);

  // Turns the gradient border toward the pointer.
  const track = (event: MouseEvent, index: number) => {
    const card = cards.current[index];
    if (!card) return;
    const box = card.getBoundingClientRect();
    const angle = Math.atan2(event.clientY - (box.top + box.height / 2), event.clientX - (box.left + box.width / 2)) * (180 / Math.PI) + 90;
    card.style.setProperty('--sweep-angle', `${angle}deg`);
  };

  return (
    <section id="audience" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <span className={styles.label}>Use cases</span>
          <h2 className={styles.title}>Who is Pull Pilot for?</h2>
        </div>
        <div className={styles.cardRow}>
          {AUDIENCES.map(({ icon: Icon, title, text }, index) => (
            <div
              key={title}
              ref={el => { cards.current[index] = el; }}
              className={styles.sweepCard}
              onMouseMove={event => track(event, index)}
            >
              <div className={styles.cardIcon}><Icon size={52} strokeWidth={1.1} /></div>
              <p className={styles.cardTitle}>{title}</p>
              <p className={styles.cardText}>{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
