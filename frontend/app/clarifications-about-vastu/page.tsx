import Link from "next/link";

export const metadata = {
  title: "Clarifications about Vastu | MySpace",
  description: "What Vastu means, why it is unreliable, and where does MySpace use it in your room design.",
};

export default function VastuClarificationPage() {
  return (
    <main className="ys-clarification">
      <Link className="ys-logo" href="/" aria-label="MySpace home">
        <img className="ys-logo-image" src="/myspace-logo.png" alt="" />
        <strong>MySpace</strong>
      </Link>
      <h1>Clarifications about Vastu</h1>
      <p>
        Vastu Shastra is an Indian tradition that offers guidance on how to orient buildings
        and arrange rooms and furniture. Some people follow it for cultural or personal reasons.
      </p>
      <h2>What can Vastu tell you?</h2>
      <p>
        You can measure how much morning light reaches a bed near an east-facing window.
        There is no reliable scientific evidence that placing the bed in a particular direction
        brings prosperity or good fortune. Vastu rules cannot reliably predict those outcomes.
      </p>
      <h2>How MySpace uses Vastu</h2>
      <p>
        <strong>
          Vastu guidance is off by default. We only apply it when you explicitly enable it
          in your room brief. If you leave it off, your design won't use Vastu rules.
        </strong>
      </p>
      <h2>What the guidance covers</h2>
      <p>
        <strong>
          MySpace offers Vastu as traditional guidance only. It provides no scientific guarantee,
          architectural certification, safety review, legal advice, or promise of any outcome.
        </strong>
      </p>
      <Link className="ys-outline-button" href="/">Back to home</Link>
    </main>
  );
}
