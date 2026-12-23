"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ExportBriefClient } from "../../components/ExportBriefClient";

function Brief() {
  const query = useSearchParams();
  const id = query.get("id");
  const revisionId = query.get("revision_id") ?? query.get("revision") ?? undefined;
  return id ? <ExportBriefClient key={JSON.stringify([id, revisionId])} designId={id} revisionId={revisionId} />
    : <a href="/workspace/">Open your workspace</a>;
}

export default function BriefPage() {
  return <Suspense fallback="Opening design brief…"><Brief /></Suspense>;
}
