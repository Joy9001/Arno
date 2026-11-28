import { CompositeAttachmentAdapter } from "@assistant-ui/react";
import { photoAttachmentAdapter } from "./photo-attachment";
import { statementAttachmentAdapter } from "./statement-attachment";

// The first adapter that accepts a file takes it: images reach the agent as photos, and other
// files upload as documents that open no import until the agent judges them a statement.
export const chatAttachmentAdapter = new CompositeAttachmentAdapter([
  photoAttachmentAdapter,
  statementAttachmentAdapter,
]);
