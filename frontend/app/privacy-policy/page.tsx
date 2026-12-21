import Link from "next/link";
import { LegalPage, OperatorDetails } from "../components/LegalPage";

export const metadata = {
  title: "Privacy Policy | MySpace",
  description: "How MySpace uses and protects personal information, and how to manage your data or delete your account.",
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy"
    summary={<>This policy explains how MySpace handles personal information when you use our design services. You can <a href="#deletion">delete a project</a>, <a href="#account">request account deletion</a> or <a href="#contact">contact us about your data</a>.</>}
    sections={[
      ["scope", "Who we are", <p>The <a href="#contact">MySpace operator</a> is responsible for the personal information collected through www.myspace.design. This policy applies to visitors, account holders and customers. Our <Link href="/terms-and-conditions">Terms and Conditions</Link> govern use of the service.</p>],
      ["information", "Information we collect and use", <>
        <p><strong>Account and profile.</strong> We use your sign-in identifier, verified email address, name and profile picture to recognise you and manage your account. We do not receive your Google password. Optional details such as your location, home type and preferred units help personalise your designs.</p>
        <p><strong>Projects.</strong> We process the photos, descriptions, measurements, budgets, preferences and messages you submit to create and revise room designs. We keep your drafts, designs, shopping lists and project history so you can return to them. We use Vastu preferences only when you enable that feature.</p>
        <p><strong>Purchases.</strong> If you buy a plan or credits, we may receive billing details, payment status, transaction references and subscription information. We use these records to provide access, manage renewals, resolve disputes, process refunds and meet accounting obligations.</p>
        <p><strong>Site activity and support.</strong> We use essential cookies to sign you in and maintain your session. We may process IP addresses, browser information, access times, error reports and support correspondence to operate the service, investigate misuse and respond to requests.</p>
      </>],
      ["providers", "Sharing and AI processing", <>
        <p>We share information needed to provide the features you use with service providers that support authentication, hosting, storage, payments and design generation. We may also disclose information to meet legal obligations, respond to lawful requests or protect people and the service against misuse.</p>
        <p>AI providers may process your room brief, instructions, preferences, uploaded photos and generated images to produce or revise your designs. If you request a 3D preview, the selected design image and project title may be sent to a specialist provider.</p>
        <p>OpenAI may retain API inputs and outputs to provide the service and monitor abuse. OpenAI states that it does not use API data to train its models by default. Training use requires an explicit opt-in by the API customer. This applies to OpenAI's processing only. See <a href="https://developers.openai.com/api/docs/guides/your-data/">OpenAI's API data policy</a> and <a href="https://openai.com/policies/services-agreement/">Services Agreement</a>. The <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a> applies to personal information within its own scope and excludes content handled on behalf of API customers.</p>
        <p>We and our providers may process or store users' information outside their country of residence, subject to applicable data protection requirements.</p>
      </>],
      ["security", "Security and retention", <>
        <p>We limit access to private projects and images to authenticated accounts with the appropriate permissions. We use session verification and access controls to protect personal information against unauthorised access, alteration and disclosure. We notify affected individuals and authorities of breaches when required by law.</p>
        <p>We retain account information while your account is active and keep saved projects until you delete them or close the account. We may keep limited billing, security or dispute records for as long as required by law or necessary to resolve a claim. Residual backup copies expire according to the applicable backup schedule.</p>
      </>],
      ["deletion", "Delete a project", <>
        <p>Select <strong>Delete</strong> beside a project in your workspace and confirm. This removes the project, its uploaded photos, generated images, drafts, revisions, chat history and shopping lists from active MySpace storage. Other projects and your account remain available.</p>
        <p>If deletion fails, retry or contact us. Some files may already have been removed. Deletion cannot be undone.</p>
      </>],
      ["account", "Delete your account", <>
        <p>Open your profile picture and select <strong>Manage account</strong>. Under the profile form, follow the <Link href="/delete-account">Delete account</Link> link. Enter your sign-in email, check the confirmation box and select <strong>Permanently delete account</strong>. We check the email against your signed-in account. You can also email <a href="mailto:contact@myspace.design?subject=Delete%20my%20MySpace%20account">contact@myspace.design</a> from your sign-in address to request deletion.</p>
        <p>We remove your project images before deleting the associated projects and your account. If the process fails, some files may already have been removed. Contact us if you do not receive confirmation. We also attempt to clear older drafts for your account on the device used for deletion.</p>
        <p>Once deletion is complete, access ends and we remove your profile, active sessions and all associated projects and content from our active systems, subject to the limited retention described above. This includes uploaded photos, designs, revisions, messages and saved preferences. Deleting your MySpace account does not delete your Google account.</p>
        <p>Project and account deletion cannot remove files you downloaded, shared or saved on other devices. Copies held by external providers, including separately hosted 3D previews, may require additional removal requests. Contact us for assistance.</p>
      </>],
      ["rights", "Your rights and choices", <>
        <p>At signup and sign-in, we ask you to agree separately to the <Link href="/terms-and-conditions">Terms and Conditions</Link> and this Privacy Policy. These choices do not replace any additional consent required by law.</p>
        <p>Choose <strong>Manage account</strong> to edit your profile. You can contact us to request access, correction, completion or erasure of your information, ask how it has been shared, withdraw consent or nominate someone to exercise your rights where permitted. We may request information to verify your identity.</p>
        <p>Withdrawing consent affects future processing based on that consent and may limit related features. You may raise a complaint with our grievance officer and pursue remedies available under applicable law.</p>
      </>],
      ["children", "Children's privacy", <p>MySpace accounts are intended for adults. We do not knowingly collect personal information from children. If we learn that a child's personal information was submitted, we will investigate and take appropriate steps to remove it.</p>],
      ["updates", "Policy changes", <p>We will update the date on this page when the policy changes, notify you of material changes through the service or email and seek additional consent where required.</p>],
      ["contact", "Contact and grievances", <>
        <p>Send privacy questions, complaints and deletion requests to the contact below. We will respond within applicable legal deadlines.</p>
        <OperatorDetails />
      </>],
    ]}
  />;
}
