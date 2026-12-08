import { strict as assert } from "node:assert";
import { test } from "node:test";
import { emptyDraft, messageDraft, outgoingBody, recipientAddresses, replyRecipients } from "./compose";
import type { MailMessageDetail } from "./contracts";
const message: MailMessageDetail = {
 id:"message-1", subject:"RE: Project", preview:"Hello", body:"Hello\nSecond line", date:"2026-12-08T08:42:00Z",
 from:{name:"Sender",address:"sender@example.com"}, to:[{name:"Me",address:"me@example.com"},{name:"Team",address:"team@example.com"}],
 cc:[{name:"Team",address:"TEAM@example.com"},{name:"Other",address:"other@example.com"}], isRead:false,hasAttachments:false,
};
test("reply respects Reply-To, excludes self and deduplicates all participants",()=>{
 const source={...message,replyTo:[{name:"Support",address:"support@example.com"}]};
 assert.deepEqual(replyRecipients(source,"ME@example.com"),["support@example.com"]);
 assert.deepEqual(replyRecipients(source,"ME@example.com",true),["support@example.com","TEAM@example.com","other@example.com"]);
 const sent={...message,from:{name:"Me",address:"me@example.com"}};
 assert.deepEqual(replyRecipients(sent,"me@example.com"),["team@example.com"]);
});
test("reply carries original identity and quote without duplicating Re prefix",()=>{
 const draft=messageDraft("reply",message,"me@example.com");
 assert.equal(draft.subject,"RE: Project");
 assert.equal(draft.replyToMessageId,"message-1");
 assert.match(outgoingBody({...draft,body:"Answer"}),/^Answer\n\n/);
 assert.match(draft.quote,/> Hello\n> Second line/);
 assert.equal(outgoingBody({...draft,body:"Answer",includeQuote:false}),"Answer");
});
test("forward starts with an empty recipient and never links as a reply",()=>{
 const draft=messageDraft("forward",message,"me@example.com");
 assert.equal(draft.to,""); assert.equal(draft.replyToMessageId,undefined);
 assert.equal(draft.subject,"Fwd: RE: Project");
 assert.deepEqual(recipientAddresses("a@example.com; b@example.com, A@example.com"),["A@example.com","b@example.com"]);
 assert.equal(outgoingBody(emptyDraft()),"");
});
