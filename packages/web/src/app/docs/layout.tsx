import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";
import { Grain } from "@/components/Grain";
import DocsSearch from "@/components/docs/Search";
import { source } from "@/lib/docs-source";
import { COURSE_PATH, VERIFY_PATH } from "@/lib/site.ts";

// The docs are part of the site: the same black, copper and type, and the same two links out. The
// site has one colour scheme, so there is no light and dark switch here either.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RootProvider theme={{ enabled: false }} search={{ SearchDialog: DocsSearch }}>
      <Grain />
      <DocsLayout
        tree={source.getPageTree()}
        nav={{
          url: "/",
          title: (
            <>
              <span className="docs-brand">Sillu</span>
              <span className="docs-brand-tag">Docs</span>
            </>
          ),
        }}
        links={[
          { text: "Lessons", url: COURSE_PATH },
          { text: "Verify a chip", url: VERIFY_PATH },
        ]}
        themeSwitch={{ enabled: false }}
        sidebar={{ defaultOpenLevel: 1 }}
        containerProps={{ className: "docs" }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
