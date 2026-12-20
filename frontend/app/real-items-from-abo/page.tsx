import Link from "next/link";

export const metadata = {
  title: "Real items in your room | MySpace",
  description: "How MySpace uses Amazon Berkeley Objects product photos to guide your room design and shopping list.",
};

export default function RealItemsPage() {
  return (
    <main className="ys-clarification">
      <Link className="ys-logo" href="/" aria-label="MySpace home">
        <img className="ys-logo-image" src="/myspace-logo.png" alt="" />
        <strong>MySpace</strong>
      </Link>
      <h1>What do “Real items” mean?</h1>
      <p>
        When MySpace suggests a sofa for your living room, it searches a furniture
        catalogue built from real product listings. The catalogue uses a selection
        of items from Amazon Berkeley Objects (ABO).
      </p>
      <h2>What is ABO?</h2>
      <p>
        ABO is a public dataset of over 147,000 product listings. It includes product
        photos and descriptions in multiple languages. Some items also have 360° views
        or 3D models. You can explore the{" "}
        <a href="https://registry.opendata.aws/amazon-berkeley-objects/">
          Amazon Berkeley Objects dataset on AWS
        </a>.
      </p>
      <h2>How does a product get into your design?</h2>
      <p>
        MySpace uses your room dimensions, style and budget to find suitable furniture.
        When a product photo is available, it is given to the image generator as a visual
        reference. For example, a sofa photo helps the generator recreate the shape of
        the arms, the upholstery and the legs from the viewpoint of your room.
      </p>
      <h2>Will the furniture look exactly the same?</h2>
      <p>
        The AI draws a new image, so colours, proportions and small details can change.
        Some pieces may only have a close catalogue match. Check the product photo and
        dimensions in your shopping list, then confirm the current price and availability
        with the seller before buying.
      </p>
      <Link className="ys-outline-button" href="/">Back to home</Link>
    </main>
  );
}
