import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultProjectProgress,
  parseProjectProgressContent,
  type ProjectProgressPhoto,
} from "@mgl/types";
import { validateProjectEditorContent } from "./project-editor-validation";

const photo: ProjectProgressPhoto = {
  id: "00000000-0000-4000-8000-000000000001",
  imageUrl:
    "/api/forms/mgl-club/website-images/00000000-0000-4000-8000-000000000002.webp",
  caption: "Барилгын явц",
  takenOn: "2026-12-18",
};

test("the published default content can be saved without changes", () => {
  assert.equal(validateProjectEditorContent(defaultProjectProgress().content), null);
});

test("an unfinished new section takes the owner to that section", () => {
  const content = defaultProjectProgress().content;
  const added = {
    id: "new-section",
    title: " \n ",
    body: "",
    imageUrl: "",
    caption: "",
  };
  const issue = validateProjectEditorContent({
    ...content,
    sections: [...content.sections, added],
  });
  assert.ok(issue);
  assert.equal(issue.panel, "sections");
  assert.equal(issue.itemId, added.id);
  assert.ok(issue.message.trim());
});

test("all information sections may be removed and the remaining page published", () => {
  const content = { ...defaultProjectProgress().content, sections: [] };
  assert.equal(validateProjectEditorContent(content), null);
  assert.deepEqual(parseProjectProgressContent(content)?.sections, []);
});

test("edited sections retain their chosen publication order", () => {
  const content = defaultProjectProgress().content;
  const sections = [...content.sections].reverse().map((section) => ({
    ...section,
    title: `${section.title} · Шинэчилсэн`,
  }));
  const draft = { ...content, sections };
  assert.equal(validateProjectEditorContent(draft), null);
  assert.deepEqual(parseProjectProgressContent(draft)?.sections, sections);
});

test("a bad section image selects its section rather than the overview", () => {
  const content = defaultProjectProgress().content;
  const section = {
    ...content.sections[1],
    imageUrl: "https://untrusted.example/image.jpg",
  };
  const issue = validateProjectEditorContent({
    ...content,
    sections: [content.sections[0], section],
  });
  assert.equal(issue?.panel, "sections");
  assert.equal(issue?.itemId, section.id);
});

test("removing all facts is allowed, but adding an unfinished fact requires attention", () => {
  const content = defaultProjectProgress().content;
  assert.equal(validateProjectEditorContent({ ...content, facts: [] }), null);
  for (const fact of [
    { id: "new-fact", value: "", label: "Давхар" },
    { id: "new-fact", value: "16", label: " \n " },
  ]) {
    assert.equal(
      validateProjectEditorContent({ ...content, facts: [fact] })?.panel,
      "facts",
    );
  }
});

test("optional overview and section images may be removed", () => {
  const content = defaultProjectProgress().content;
  const draft = {
    ...content,
    heroImageUrl: "",
    aboutImageUrl: "",
    sections: content.sections.map((section) => ({ ...section, imageUrl: "" })),
  };
  assert.equal(validateProjectEditorContent(draft), null);
  const parsed = parseProjectProgressContent(draft);
  assert.ok(parsed);
  assert.equal(parsed.heroImageUrl, "");
  assert.equal(parsed.aboutImageUrl, "");
  assert.ok(parsed.sections.every((section) => section.imageUrl === ""));
});

test("missing main and masterplan titles open the relevant fields", () => {
  const content = defaultProjectProgress().content;
  assert.equal(
    validateProjectEditorContent({ ...content, title: " \n " })?.panel,
    "overview",
  );
  assert.equal(
    validateProjectEditorContent({ ...content, masterplanTitle: " " })?.panel,
    "masterplan",
  );
});

test("invalid photo images and dates select the affected photo", () => {
  const content = defaultProjectProgress().content;
  const first = { ...photo, takenOn: "" };
  for (const patch of [
    { imageUrl: "https://untrusted.example/photo.webp" },
    { imageUrl: "" },
    { takenOn: "2026-02-30" },
    { takenOn: "2026-13-01" },
  ]) {
    const invalid = {
      ...photo,
      id: "00000000-0000-4000-8000-000000000003",
      ...patch,
    };
    const issue = validateProjectEditorContent({
      ...content,
      photos: [first, invalid],
    });
    assert.ok(issue);
    assert.equal(issue.panel, "photos");
    assert.equal(issue.itemId, invalid.id);
  }
});

test("photos can be added, reordered, and removed without requiring captions or dates", () => {
  const content = defaultProjectProgress().content;
  const added = {
    ...photo,
    id: "00000000-0000-4000-8000-000000000003",
    caption: "",
    takenOn: "",
  };
  for (const photos of [[photo, added], [added, photo], [added], []]) {
    const draft = { ...content, photos };
    assert.equal(validateProjectEditorContent(draft), null);
    assert.deepEqual(parseProjectProgressContent(draft)?.photos, photos);
  }
});

test("overlong project status directs the owner to the photo panel", () => {
  const issue = validateProjectEditorContent({
    ...defaultProjectProgress().content,
    statusLabel: "я".repeat(161),
  });
  assert.equal(issue?.panel, "photos");
  assert.equal(issue?.itemId, undefined);
});

test("Mongolian text is accepted and trimmed without changing its characters", () => {
  const content = defaultProjectProgress().content;
  const draft = {
    ...content,
    title: "  МГЛ Плаза · Өргөө  ",
    summary: "\n Хотын төвд — бүхэнд ойр. \n",
    description: "  Өргөн цонхтой.\n\nҮйлчилгээ нэг дор.  ",
    facts: [{ id: "area", value: "  71.37 м²  ", label: "  ӨРӨӨНИЙ ТАЛБАЙ  " }],
    sections: [
      {
        id: "introduction",
        title: "  Төслийн давуу тал  ",
        body: "  Өдөр тутмын хэрэгцээ\n\nҮүдний талбай  ",
        imageUrl: "",
        caption: "",
      },
    ],
    photos: [{ ...photo, caption: "  Өргөтгөлийн ажлын явц  " }],
  };
  assert.equal(validateProjectEditorContent(draft), null);
  const parsed = parseProjectProgressContent(draft);
  assert.ok(parsed);
  assert.equal(parsed.title, "МГЛ Плаза · Өргөө");
  assert.equal(parsed.summary, "Хотын төвд — бүхэнд ойр.");
  assert.equal(parsed.description, "Өргөн цонхтой.\n\nҮйлчилгээ нэг дор.");
  assert.deepEqual(parsed.facts, [
    { id: "area", value: "71.37 м²", label: "ӨРӨӨНИЙ ТАЛБАЙ" },
  ]);
  assert.equal(parsed.sections[0].body, "Өдөр тутмын хэрэгцээ\n\nҮүдний талбай");
  assert.equal(parsed.photos[0].caption, "Өргөтгөлийн ажлын явц");
  assert.equal(draft.title, "  МГЛ Плаза · Өргөө  ");
});
