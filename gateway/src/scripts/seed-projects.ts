import crypto from 'node:crypto';
import { db } from '../db/index.js';
import {
  addMoment,
  appendSegment,
  createMeeting,
  createProject,
  createShareToken,
  saveActionItems,
  saveNotes,
  upsertSpeaker
} from '../db/repos/index.js';
import { indexMeetingChunks } from '../rag/askService.js';

/**
 * Seeds 2 projects ("Project Alpha" with 10 meetings and "Project Beta" with 3 meetings
 * containing a secret fact "Project Nebula" that exists ONLY in Project Beta).
 * Usage: tsx gateway/src/scripts/seed-projects.ts
 */
export async function seedProjectsForOwner(ownerToken?: string) {
  const token = ownerToken || `own_${crypto.randomBytes(16).toString('hex')}`;
  const ownerTokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const projA = await createProject({
    ownerTokenHash,
    name: 'Project Alpha',
    description: 'Core Q4 product launch and pricing rollout.',
    colorIndex: 0
  });

  const projB = await createProject({
    ownerTokenHash,
    name: 'Project Beta',
    description: 'Confidential R&D initiative (Project Nebula).',
    colorIndex: 2
  });

  const alphaSpecs = [
    { title: 'Kickoff & Scope', decision: 'Launch beta on Nov 15', quote: 'We agreed to launch beta on Nov 15.', owner: 'Priya', task: 'Finalize onboarding flow', due: '2026-11-10' },
    { title: 'Pricing Review 1', decision: 'Set Starter plan at $19', quote: 'Let us set Starter plan at $19 per seat.', owner: 'Arjun', task: 'Update Stripe price IDs', due: '2026-11-12' },
    { title: 'Architecture Sync', decision: 'Use pgvector HNSW index', quote: 'We will use pgvector HNSW index for retrieval.', owner: 'Kaushal', task: 'Benchmark vector latency', due: '2026-11-14' },
    { title: 'Design Crit', decision: 'Keep dark navy theme', quote: 'Keep dark navy theme across all notes screens.', owner: 'Meera', task: 'Audit contrast ratios', due: '2026-11-16' },
    { title: 'Security Check', decision: 'Enforce 128-bit workspace keys', quote: 'Enforce 128-bit workspace keys for all owners.', owner: 'Priya', task: 'Add rate limit on restore', due: '2026-11-18' },
    { title: 'Pricing Review 2', decision: 'Revise Starter plan to $24', quote: 'Actually let us revise Starter plan to $24 per seat.', owner: 'Arjun', task: 'Notify early waitlist', due: '2026-11-20' },
    { title: 'Customer Pilot', decision: 'Onboard 5 design partners', quote: 'Onboard 5 design partners next week.', owner: 'Meera', task: 'Send pilot invites', due: null },
    { title: 'Mobile QA', decision: 'Support 390px stacked layout', quote: 'Support 390px stacked layout on mobile.', owner: 'Kaushal', task: 'Verify 44px tap targets', due: '2026-11-22' },
    { title: 'Support Prep', decision: 'Add inline confirmation for delete', quote: 'Add inline confirmation for delete actions.', owner: 'Priya', task: 'Write help docs', due: '2026-11-24' },
    { title: 'Go-Live Readiness', decision: 'Greenlight production deploy', quote: 'Greenlight production deploy for Friday.', owner: 'Kaushal', task: 'Tag release v1.0', due: '2026-11-25' }
  ];

  const alphaMeetingIds: string[] = [];
  for (let i = 0; i < alphaSpecs.length; i++) {
    const spec = alphaSpecs[i];
    const m = await createMeeting({
      title: spec.title,
      ownerTokenHash,
      projectId: projA.id,
      language: 'en'
    });
    alphaMeetingIds.push(m.id);

    await upsertSpeaker(m.id, { id: 'mic:0', firstSeenMs: 0, color: '0', displayName: spec.owner, aliasOf: null });
    await upsertSpeaker(m.id, { id: 'tab:0', firstSeenMs: 5000, color: '1', displayName: 'Kaushal', aliasOf: null });

    await appendSegment({
      meetingId: m.id,
      speaker: spec.owner,
      speakerId: 'mic:0',
      channel: 'mic',
      startMs: 5000,
      endMs: 12000,
      text: spec.quote
    });
    await appendSegment({
      meetingId: m.id,
      speaker: 'Kaushal',
      speakerId: 'tab:0',
      channel: 'tab',
      startMs: 14000,
      endMs: 22000,
      text: `Sounds good, ${spec.owner} will ${spec.task.toLowerCase()}.`
    });
    await addMoment({ meetingId: m.id, atMs: 5000, label: spec.decision });

    await saveNotes(m.id, {
      title: spec.title,
      summary: `${spec.title} covered ${spec.decision}.`,
      keyPoints: [spec.decision],
      decisions: [{ text: spec.decision, atMs: 5000, quote: spec.quote }],
      actionItems: [
        {
          task: spec.task,
          owner: spec.owner,
          ownerSpeakerId: 'mic:0',
          due: spec.due,
          atMs: 14000,
          quote: `Sounds good, ${spec.owner} will ${spec.task.toLowerCase()}.`
        }
      ],
      openQuestions: []
    });
    await saveActionItems(m.id, [
      { task: spec.task, owner: spec.owner, due: spec.due, atMs: 14000 }
    ]);
    await createShareToken(m.id);
    await indexMeetingChunks(m.id);
  }

  // Project B with secret planted fact ONLY in Project B
  const secretMeeting = await createMeeting({
    title: 'Project Nebula Secret Sync',
    ownerTokenHash,
    projectId: projB.id,
    language: 'en'
  });
  await upsertSpeaker(secretMeeting.id, { id: 'mic:0', firstSeenMs: 0, color: '0', displayName: 'Vikram', aliasOf: null });
  await appendSegment({
    meetingId: secretMeeting.id,
    speaker: 'Vikram',
    speakerId: 'mic:0',
    channel: 'mic',
    startMs: 4000,
    endMs: 12000,
    text: 'The secret codename for our Q1 hardware device is Project Nebula and budget is $990k.'
  });
  await saveNotes(secretMeeting.id, {
    title: 'Project Nebula Secret Sync',
    summary: 'Reviewed Project Nebula hardware budget of $990k.',
    keyPoints: ['Codename is Project Nebula'],
    decisions: [
      {
        text: 'Approve Project Nebula $990k budget',
        atMs: 4000,
        quote: 'The secret codename for our Q1 hardware device is Project Nebula and budget is $990k.'
      }
    ],
    actionItems: [],
    openQuestions: []
  });
  await indexMeetingChunks(secretMeeting.id);

  return { token, ownerTokenHash, projA, projB, alphaMeetingIds, secretMeetingId: secretMeeting.id };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedProjectsForOwner()
    .then((res) => {
      console.log('Seeded projects:', {
        projA: res.projA.id,
        projB: res.projB.id,
        alphaMeetings: res.alphaMeetingIds.length
      });
      return db.$client.end();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
