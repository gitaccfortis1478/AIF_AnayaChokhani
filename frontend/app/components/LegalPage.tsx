import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./LegalPage.module.css";

export function ContactEmail() {
  return <a href="mailto:contact@myspace.design">contact@myspace.design</a>;
}

export function OperatorDetails() {
  return (
    <dl className={styles.details}>
      <dt>Website</dt><dd><a href="https://www.myspace.design">www.myspace.design</a></dd>
      <dt>Project creator</dt><dd>Anaya Chokhani</dd>
      <dt>Legal operator</dt><dd>[***]</dd>
      <dt>Business address</dt><dd>[***]</dd>
      <dt>Grievance officer and designation</dt><dd>[***]</dd>
      <dt>Support, privacy and grievances</dt><dd><ContactEmail /></dd>
      <dt>Phone</dt><dd>[***]</dd>
    </dl>
  );
}

export function LegalPage({ title, summary, sections }: {
  title: string;
  summary: ReactNode;
  sections: [id: string, heading: string, content: ReactNode][];
}) {
  return (
    <main className={styles.page} id="top">
      <header>
        <Link className="ys-logo" href="/" aria-label="MySpace home">
          <img className="ys-logo-image" src="/myspace-logo.png" alt="" />
          <strong>MySpace</strong>
        </Link>
        <Link href="/">Back to home</Link>
      </header>
      <h1>{title}</h1>
      <p className={styles.date}>Updated 21 December 2026 · Effective on publication</p>
      <div className={styles.summary}>{summary}</div>
      <div className={styles.columns}>
        <nav aria-label="On this page">
          <strong>On this page</strong>
          <ol>{sections.map(([id, heading]) => <li key={id}><a href={`#${id}`}>{heading}</a></li>)}</ol>
        </nav>
        <article>
          {sections.map(([id, heading, content], index) => (
            <section id={id} key={id}>
              <h2>{index + 1}. {heading}</h2>
              {content}
            </section>
          ))}
        </article>
      </div>
      <footer>
        <Link href="/terms-and-conditions">Terms and Conditions</Link>
        <Link href="/privacy-policy">Privacy Policy</Link>
        <a href="#top">Back to top ↑</a>
      </footer>
    </main>
  );
}
