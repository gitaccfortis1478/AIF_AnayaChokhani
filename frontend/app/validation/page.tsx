"use client";

import { useEffect } from "react";

export default function WorkspaceRedirect() {
  useEffect(() => { window.location.replace("/workspace/"); }, []);
  return <a href="/workspace/">Open your workspace</a>;
}
