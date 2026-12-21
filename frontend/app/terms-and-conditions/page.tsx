import Link from "next/link";
import { ContactEmail, LegalPage, OperatorDetails } from "../components/LegalPage";

export const metadata = {
  title: "Terms and Conditions | MySpace",
  description: "Terms for using MySpace, including room uploads, AI designs, pricing, refunds and account closure.",
};

export default function TermsPage() {
  return <LegalPage title="Terms and Conditions"
    summary={<>MySpace is a free planning tool. Check measurements, prices and safety with qualified people before acting on a design. Read about <a href="#refunds">refunds</a> or see how to <Link href="/privacy-policy#deletion">delete your data</Link>.</>}
    sections={[
      ["introduction", "Introduction", <>
        <p>These terms cover the MySpace website, account, design tools and related services at www.myspace.design. “We” and “us” refer to the operator identified in <a href="#contact">section 24</a>. Anaya Chokhani created the project.</p>
        <p>By creating an account or using the services, you agree to these terms and acknowledge our <Link href="/privacy-policy">Privacy Policy</Link>. If you disagree, please do not use the services.</p>
      </>],
      ["services", "What MySpace offers", <p>MySpace helps you plan and visualise residential spaces. You can describe a room, provide measurements and photos, explore layouts, revise AI images and compare furniture, finishes and estimated costs. Some features depend on availability, location or the stage of development.</p>],
      ["eligibility", "Eligibility", <>
        <p>You must be at least 18 and legally competent to contract to open and manage an account. Provide accurate information and use MySpace lawfully.</p>
        <p>A parent or legal guardian may plan a room for a child using the adult’s own account. The adult must control the account and supervise any involvement by the child. Do not submit a child’s personal details or identifiable images.</p>
      </>],
      ["security", "Account security", <p>Use your own Google account. Protect your credentials, sign out on shared devices and report suspected unauthorised access promptly to <ContactEmail />. You are responsible for authorised activity on your account. We may verify ownership or temporarily restrict access to address fraud, misuse or security risks.</p>],
      ["ai", "AI designs and recommendations", <>
        <p>AI can misread photos, invent objects and misrepresent colours, materials, clearances and dimensions. Similar inputs can produce different results, and other users may receive similar designs.</p>
        <p>Check important details independently before buying anything or changing your home. A convincing image cannot establish that a design is feasible, safe or compliant with building requirements.</p>
      </>],
      ["measurements", "Floor plans and measurements", <p>Layouts are preliminary planning aids. They carry no architectural certification or construction approval. Verify dimensions, walls, openings, structural loads, wiring, plumbing, ventilation, light, fire safety and accessibility on site. Consult qualified professionals and check building codes, housing society rules and permissions before making changes.</p>],
      ["vastu", "Optional Vastu guidance", <p>Vastu (Vaastu) is off by default. When you enable it, we use traditional principles and your directional information to suggest placements. This guidance offers no scientific guarantee, safety review, architectural certification, legal advice or promise of health, prosperity or any other outcome. <Link href="/clarifications-about-vastu">Read about its limitations</Link>.</p>],
      ["estimates", "Budget estimates and products", <>
        <p>MySpace uses a selection of <Link href="/real-items-from-abo">Amazon Berkeley Objects catalogue items</Link>. We estimate rupee prices using category ranges, dimensions and materials. A shopping list adds estimated prices for the quantities selected. These figures are planning estimates, not live prices or binding quotations.</p>
        <p>Check the seller’s specifications, stock, quality, dimensions and total cost. Location, customisation, taxes, delivery, labour and installation can change the amount you pay. A listing carries no guarantee or endorsement. We will identify sponsored recommendations where required.</p>
      </>],
      ["uploads", "Your content and uploads", <>
        <p>You retain your rights in photos, sketches, plans, descriptions and other content you submit. Give us only material you have permission to share and process. Avoid faces, addresses, identity documents, screens and private correspondence.</p>
        <p>You grant us a limited, non-exclusive licence to host, copy, analyse, adapt and display that material, including through service providers, to operate the features you request, secure the service and meet legal obligations. This includes generating designs and revisions. The licence ends when the content is deleted, except as needed for the limited retention described in our Privacy Policy.</p>
        <p>We may remove content that violates these terms, another person’s rights or the law.</p>
      </>],
      ["rights", "Intellectual property", <>
        <p>The operator and its licensors retain their rights in the software, interface, branding and original materials. Third-party products, marks and catalogue assets remain subject to their respective rights and licences.</p>
        <p>You may download and share designs for lawful personal or internal planning, including with a contractor. AI outputs may lack copyright protection, resemble other work or involve third-party rights. Check permissions before commercial redistribution. Nothing here limits rights available under law or an applicable open licence.</p>
      </>],
      ["conduct", "Acceptable use", <p>Do not gain unauthorised access, bypass controls, distribute malware, disrupt the service, overload it with automation, scrape without permission, impersonate others or use MySpace for fraud or unlawful or harmful content. Respect privacy and intellectual property. Do not reverse engineer or resell protected software except where the law or a licence permits it.</p>],
      ["pricing", "Free access and future plans", <>
        <p>The current service is free. MySpace has no checkout, paid design credits, recurring subscriptions or automatic renewals. Entering a room budget does not authorise a payment.</p>
        <p>If we introduce paid features, we will describe prices, taxes, inclusions, billing frequency, cancellation, refunds and any credit expiry before purchase. We will require your agreement before charging you. Creating a free account does not enrol you in a future paid plan.</p>
      </>],
      ["refunds", "Cancellations and refunds", <>
        <p>There is currently no MySpace subscription to cancel or service fee to refund. You can stop using MySpace at any time. For account closure, see <a href="#closure">section 21</a>.</p>
        <p><strong>Unexpected charge?</strong> If a charge appears to come from MySpace, contact your bank or payment provider promptly and email <ContactEmail /> with the date, amount and a redacted reference. Never send card details, PINs, passwords or one-time codes. We will investigate and address any amount we received in error, including any refund due under law.</p>
        <p>If you buy an item from a retailer, contact that seller about orders, cancellations, returns or refunds. MySpace does not collect the purchase price. Nothing here limits statutory consumer remedies.</p>
      </>],
      ["providers", "Third-party services and links", <p>We rely on sign-in, hosting, storage and AI providers. Our <Link href="/privacy-policy#providers">Privacy Policy</Link> explains what they receive. Independent retailers and linked sites have their own terms and privacy practices. Review them before sharing data or placing an order.</p>],
      ["availability", "Availability and changes", <p>Maintenance, network issues, security incidents and provider outages can interrupt features. We may change or discontinue tools and will give advance notice of significant changes where practical. Save copies of designs you want to keep.</p>],
      ["beta", "Experimental features", <p>Experimental features, including 3D previews where available, may fail, change or produce incomplete results. Do not rely on them for financial, structural or safety decisions. Your statutory rights still apply.</p>],
      ["privacy", "Privacy and data protection", <p>Read the <Link href="/privacy-policy">Privacy Policy</Link> for how we handle account details, projects and deletion requests. Agreement to these terms does not replace any separate consent required by law.</p>],
      ["warranties", "Warranties", <p>We provide the service as available, subject to rights that the law protects. We cannot guarantee uninterrupted access, error-free outputs, regulatory compliance, supplier prices, suitability for a particular room or a particular result.</p>],
      ["liability", "Limits of liability", <p>To the extent permitted by law, we exclude liability for indirect or consequential losses arising from use of the service. This does not limit liability for fraud, wilful misconduct or any liability or remedy the law does not allow us to exclude. Seek qualified advice before implementing a design.</p>],
      ["indemnity", "Responsibility for third-party claims", <p>Where permitted by law, you agree to cover reasonable losses directly caused by your intentional misuse, unlawful activity or infringement of third-party rights in your uploads. This does not extend to losses caused by our negligence or unlawful conduct.</p>],
      ["closure", "Suspension and account closure", <>
        <p>To close your account and request deletion, email <ContactEmail /> from the address you use to sign in. See <Link href="/privacy-policy#deletion">how deletion works</Link>. Signing out alone keeps your account and projects.</p>
        <p>We may suspend or end access for fraud, security threats, serious or repeated violations or legal requirements. Where appropriate, we will explain the issue and offer an opportunity to resolve it.</p>
      </>],
      ["updates", "Changes to these terms", <p>We will identify changes by date and notify you of material changes through the service or email. We will obtain fresh acceptance when required by law.</p>],
      ["disputes", "Governing law and disputes", <p>Indian law governs these terms. You can email us to try to resolve a concern informally. Where legally competent and subject to mandatory rules, courts in Mumbai, Maharashtra may hear disputes. You remain free to approach any competent consumer commission, court or statutory authority available to you under law.</p>],
      ["contact", "Grievances and contact details", <>
        <p>Send complaints, privacy concerns or service questions to the contact below. We will acknowledge and address complaints within the applicable legal deadlines.</p>
        <OperatorDetails />
      </>],
      ["general", "General provisions", <p>These terms and the Privacy Policy govern your use of MySpace. If a provision is unenforceable, the rest continues to apply. A delay in enforcing a provision does not waive it. Mandatory legal rights take priority.</p>],
    ]}
  />;
}
