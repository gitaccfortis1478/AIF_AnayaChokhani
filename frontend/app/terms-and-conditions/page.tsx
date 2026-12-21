import Link from "next/link";
import { ContactEmail, LegalPage, OperatorDetails } from "../components/LegalPage";

export const metadata = {
  title: "Terms and Conditions | MySpace",
  description: "Terms for using MySpace, including room uploads, AI designs, pricing, refunds and account closure.",
};

export default function TermsPage() {
  return <LegalPage title="Terms and Conditions"
    summary={<>MySpace helps you plan and visualise your home. Review the <a href="#pricing">payment terms</a> and <a href="#refunds">cancellation and refund rules</a> before purchasing a plan. See our Privacy Policy for <Link href="/privacy-policy#deletion">data deletion</Link>.</>}
    sections={[
      ["introduction", "Introduction", <>
        <p>These terms cover the MySpace website, account, design tools and related services at www.myspace.design. “We” and “us” refer to the operator identified in <a href="#contact">section 24</a>.</p>
        <p>Before signing up or signing in with Google, you must check both boxes to agree to these Terms and Conditions and our <Link href="/privacy-policy">Privacy Policy</Link>. If you disagree, please do not use the services.</p>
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
      ["pricing", "Plans, payments and renewals", <>
        <p>MySpace may offer one-time purchases, design credits and subscriptions. Before you buy, the offer will specify the total price, currency, applicable taxes, included features, usage limits, billing period and any credit expiry or rollover rules. Those purchase terms form part of your agreement with us.</p>
        <p>Creating an account or entering a room budget does not authorise payment. When you confirm a purchase, you authorise our payment provider to collect the displayed amount. If payment fails, access to the purchased features may be delayed until payment is confirmed.</p>
        <p>Recurring charges apply only if you agree to automatic renewal. The renewal amount and frequency will be shown before purchase. We will notify you of material changes before they affect your subscription and seek renewed authorisation where required.</p>
      </>],
      ["refunds", "Cancellations and refunds", <>
        <p><strong>Cancellation.</strong> Use the cancellation method shown at purchase or email <ContactEmail /> from your account address. Cancellation stops future renewals. Unless you request account deletion or the purchase terms state otherwise, access continues until the end of the paid period. Signing out or deleting a project does not cancel a subscription.</p>
        <p><strong>Refund eligibility.</strong> You may request a refund for duplicate or incorrect charges, a paid service that was not delivered, or a material failure to provide what was promised. For unused credits, partially used periods and changes of mind, the refund terms disclosed before purchase apply, subject to your statutory rights. Cancellation alone does not reverse an earlier charge.</p>
        <p><strong>How to request a refund.</strong> Email <ContactEmail /> with the payment date, amount, order reference and a description of the issue. Do not send passwords, full card details or security codes. We will review the request and explain the outcome. Approved refunds will be issued to the original payment method where possible within applicable legal deadlines. Your bank may take additional time to post the credit.</p>
        <p>For a suspected unauthorised payment, contact your bank or payment provider promptly as well as MySpace.</p>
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
        <p>Open your profile picture, choose <strong>Manage account</strong> and follow the <Link href="/delete-account">Delete account</Link> link. Enter your sign-in email and confirm permanent deletion. You may also email <ContactEmail /> from your sign-in address.</p>
        <p>Save any exports first. Deletion permanently removes your projects and account, signs you out on all devices and stops future MySpace renewals. Signing in again creates a new account. Closure does not automatically refund past payments or affect your right to request a refund. See <Link href="/privacy-policy#account">how account deletion works</Link>.</p>
        <p>We may suspend or end access for fraud, security threats, serious or repeated violations or legal requirements. Where appropriate, we will explain the issue and offer an opportunity to resolve it.</p>
      </>],
      ["updates", "Changes to these terms", <p>We will identify changes by date and notify you of material changes through the service or email. We will obtain fresh acceptance when required by law.</p>],
      ["disputes", "Governing law and disputes", <p>Indian law governs these terms. You can email us to try to resolve a concern informally. Where legally competent and subject to mandatory rules, courts in Mumbai, Maharashtra may hear disputes. You may approach any competent consumer commission, court or statutory authority available to you under law.</p>],
      ["contact", "Grievances and contact details", <>
        <p>Send complaints, privacy concerns or service questions to the contact below. We will acknowledge and address complaints within the applicable legal deadlines.</p>
        <OperatorDetails />
      </>],
      ["general", "General provisions", <p>These terms and the Privacy Policy govern your use of MySpace. If a provision is unenforceable, the rest continues to apply. A delay in enforcing a provision does not waive it. Mandatory legal rights take priority.</p>],
    ]}
  />;
}
