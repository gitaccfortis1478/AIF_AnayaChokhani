import Link from "next/link";
import { ContactEmail, LegalPage, OperatorDetails } from "../components/LegalPage";

export const metadata = {
  title: "Privacy Policy | MySpace",
  description: "How MySpace handles Google sign-in, room photos, AI designs and browser drafts. Learn how to delete projects or request account closure.",
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy"
    summary={<>Your room photos can reveal personal details. Crop out people, documents, addresses and screens before uploading. You can <a href="#deletion">delete a project in your workspace</a> or <a href="#account">request account deletion by email</a>.</>}
    sections={[
      ["scope", "Who handles your data", <p>This policy covers www.myspace.design and the MySpace design tools. The <a href="#contact">operator listed below</a> is responsible for how we handle your information. Our <Link href="/terms-and-conditions">Terms and Conditions</Link> explain the service and its limitations.</p>],
      ["information", "What we collect and why", <>
        <p><strong>Sign-in.</strong> Google provides an account identifier, verified email address, name and, when available, a profile photo link. We use these to identify you, display your account and restrict access to your projects. We do not receive your Google password.</p>
        <p><strong>Profile.</strong> Your chosen name, optional location, home type and preferred measurements personalise room planning, units and design suggestions. A city or region is sufficient. Please leave out your street address.</p>
        <p><strong>Projects.</strong> We use room photos, filenames, notes, dimensions, budgets, style choices, chat messages and any optional Vastu directions to generate and revise designs. We save drafts, project and session identifiers, timestamps, AI outputs, product selections, shopping lists and revision history so you can return to them.</p>
        <p><strong>Service operation.</strong> Our servers and hosting providers may process IP addresses, browser details, request times, paths, error reports and session information to deliver the site, diagnose failures and prevent abuse. If you contact us, we use your message, contact details and attachments to respond and resolve complaints.</p>
      </>],
      ["choices", "Your choices", <>
        <p>You can browse the public pages without signing in. The workspace requires Google sign-in. You can describe a room without uploading a photo. Without photos, we cannot use your existing room as a visual reference. Vastu guidance is off unless you enable it.</p>
        <p>Only upload material you have permission to share. Photos can contain embedded information such as capture location. Remove sensitive metadata and identifying details before uploading. Avoid including other people’s personal information in prompts or files.</p>
      </>],
      ["providers", "Providers and AI processing", <>
        <p><strong>Google</strong> handles sign-in and serves profile pictures. <strong>Render</strong> hosts the application. <strong>Supabase</strong> stores account, session, project and design records. <strong>Cloudflare R2</strong> stores private project images separately from catalogue images. Backend storage can also hold local copies of designs and images.</p>
        <p><strong>OpenRouter and its selected model provider</strong> may receive room briefs and instructions for planning. <strong>OpenAI</strong> may receive prompts, relevant profile preferences, uploaded room photos, product references and generated images for design generation, editing and analysis. Only include details you are comfortable sending for processing.</p>
        <p><strong>World Labs (Marble)</strong> receives a selected generated image, a display name for the world and instructions when you request a 3D world. We request private generation. Viewing a world may also connect your browser to external asset hosts, including cdnjs and Spark, which receive network details.</p>
        <p>Providers may process or store data outside India. Their retention and handling depend on the service, configuration, agreements and applicable law. A project deletion in MySpace does not by itself certify that a provider has erased every copy.</p>
        <p>We may also disclose relevant information when required by law, to respond to lawful requests or to protect people and the service against misuse. Independent sites you visit through product or retailer links apply their own privacy policies.</p>
      </>],
      ["browser", "Cookies and browser drafts", <>
        <p>MySpace uses a temporary Google sign-in verification cookie for up to 10 minutes. A session cookie and an optional profile photo cookie can last up to 30 days. Signing out clears these account cookies and revokes the current session. Blocking required cookies can prevent sign-in.</p>
        <p>Your browser also saves drafts and photos in local site storage (IndexedDB). This storage survives sign-out. If online sync fails, the only copy of a photo or draft may be in that browser. Check for sync warnings before clearing site data.</p>
      </>],
      ["retention", "Storage and retention", <>
        <p>Saved projects remain available for ongoing use until deleted or the account is closed. Signing out or leaving an account inactive does not schedule project deletion. We keep profile information to operate the account. Expired sessions cease to grant access, although session records may remain.</p>
        <p>We may retain limited support, security or legal records where needed for resolving a complaint, investigating abuse or meeting legal duties. Backup copies may remain until the relevant backup is replaced or expires. Different providers have different retention periods. Ask us about a specific record at <ContactEmail />.</p>
      </>],
      ["deletion", "Delete a project and its images", <>
        <p><strong>In your workspace,</strong> find the project in the project list, select <strong>Delete</strong> and confirm. Save any exports you want first. There is no undo option. Close the project on other devices so an older draft is not saved again.</p>
        <p>For a cloud project, we check ownership. With project image storage enabled, we remove uploaded photos, generated versions and superseded images in that project’s private R2 folder and check it is empty before removing the Supabase project and linked design records. We also clear associated local server designs, chat sessions and the draft in the browser you used.</p>
        <p>If deletion fails, some files may already be gone. Retry the deletion or contact us with the project name and approximate date. If you deleted a project before automatic image cleanup was introduced, you can ask us to check for remaining copies.</p>
        <p><strong>Other copies.</strong> Deletion does not reach drafts in other browser profiles, downloaded PDFs, saved images or files you shared. Clear MySpace site data separately on each device to remove browser copies. This also signs you out and may remove other unsynced drafts.</p>
        <p>Deleting the project removes its saved 3D links from MySpace. It does not automatically delete worlds hosted by World Labs. Contact us for help requesting removal of external copies.</p>
      </>],
      ["account", "Delete your account", <>
        <p>Email <a href="mailto:contact@myspace.design?subject=Delete%20my%20MySpace%20account">contact@myspace.design</a> from your sign-in address with the subject “Delete my MySpace account”. Say whether you want the entire account and all projects removed or only specific data. There is no in-app account deletion button.</p>
        <p>We may ask for limited information to verify ownership. Never send a password or one-time code. We will review the request, address deletion across the systems we control, and explain any legal retention requirements or follow-up needed with providers. Closing MySpace does not delete your Google account. Revoking Google access alone does not delete your MySpace data.</p>
      </>],
      ["rights", "Access, correction and complaints", <>
        <p>Open the circular account menu and choose <strong>Edit profile</strong> to change your name, location, home type or preferred units. Your Google email is the sign-in identifier. Contact us if it needs attention.</p>
        <p>Email <ContactEmail /> to request access, a summary of processing and sharing, correction, completion, erasure, withdrawal of consent or help nominating someone to exercise your rights where applicable. Tell us what you want to change. We may need to verify your identity.</p>
        <p>Where processing depends on consent, you may withdraw it. Withdrawal applies going forward and may prevent features that need the information from working. You can raise a grievance with the officer below and use the remedies available under applicable law, including approaching a competent authority once any required steps are complete.</p>
      </>],
      ["children", "Children’s information", <p>Accounts are for adults. Parents or legal guardians can design a child’s room themselves without identifying the child. Please do not submit a child’s photo, name or other personal details. If you believe a child’s data has been submitted, contact us so we can investigate and arrange appropriate removal.</p>],
      ["security", "Keeping information secure", <p>We use account checks for private projects and images and restrict script access to session cookies. No storage or transfer method can eliminate all risk. Secure your Google account, sign out on shared devices and report suspected unauthorised access promptly. We will notify affected people and authorities when required by law.</p>],
      ["updates", "Policy changes", <p>We will update the date on this page when the policy changes, notify you of significant changes through the service or email and request additional consent where required.</p>],
      ["contact", "Contact and grievances", <>
        <p>Send privacy questions, complaints and deletion requests to the address below. We will respond within applicable legal deadlines.</p>
        <OperatorDetails />
      </>],
    ]}
  />;
}
