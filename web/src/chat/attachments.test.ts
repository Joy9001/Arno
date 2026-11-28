import { describe, expect, it } from "vitest";
import { chatAttachmentAdapter } from "./attachments";

async function typeOf(name: string, type: string) {
  const added = await chatAttachmentAdapter.add({ file: new File(["x"], name, { type }) });
  if (Symbol.asyncIterator in added) throw new Error("expected a single attachment");
  return added.type;
}

describe("chat attachment routing", () => {
  // A chat file never opens an import by itself: images go to the agent as photos, and other
  // files upload as documents the agent imports only if it judges them a statement.
  it("sends images to the photo path and PDFs to the document path", async () => {
    expect(await typeOf("shot.png", "image/png")).toBe("image");
    expect(await typeOf("June.pdf", "application/pdf")).toBe("document");
  });
});
