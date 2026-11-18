import { relations } from "drizzle-orm/relations";
import { users, studentCredentials, orgs, invitations, guardianLinks, consents, questions, subjects, learningPaths, knowledgePoints, learningPathItems, contentVersions, contentItems, lessons, lessonBlocks, assets, contentReviews, reports, classes, promptVersions, prerequisiteEdges, sessions, misconceptions, attempts, assignments, diagnoses, aiRuns, curriculumStandards, memberships, submissions, orders, plans, subscriptions, entitlements, usageLedger, jobs, lessonProgress, externalRefs, openmaicOwnerBindings, idempotencyKeys, aiFeedback, evalDatasets, evalItems, evalRuns, evalResults, paymentEvents, attemptAnnotations, learningSessions, contentKnowledgePoints, kpStandards, questionKnowledgePoints, diagnosisAttempts, classMembers, assignmentQuestions, mastery, masterySnapshots } from "./schema";

export const studentCredentialsRelations = relations(studentCredentials, ({one}) => ({
	user: one(users, {
		fields: [studentCredentials.userId],
		references: [users.id]
	}),
	org: one(orgs, {
		fields: [studentCredentials.orgId],
		references: [orgs.id]
	}),
}));

export const usersRelations = relations(users, ({many}) => ({
	studentCredentials: many(studentCredentials),
	invitations: many(invitations),
	guardianLinks_guardianUserId: many(guardianLinks, {
		relationName: "guardianLinks_guardianUserId_users_id"
	}),
	guardianLinks_studentUserId: many(guardianLinks, {
		relationName: "guardianLinks_studentUserId_users_id"
	}),
	consents_userId: many(consents, {
		relationName: "consents_userId_users_id"
	}),
	consents_subjectUserId: many(consents, {
		relationName: "consents_subjectUserId_users_id"
	}),
	questions_creatorUserId: many(questions, {
		relationName: "questions_creatorUserId_users_id"
	}),
	questions_verifiedBy: many(questions, {
		relationName: "questions_verifiedBy_users_id"
	}),
	learningPaths_userId: many(learningPaths, {
		relationName: "learningPaths_userId_users_id"
	}),
	learningPaths_createdByUserId: many(learningPaths, {
		relationName: "learningPaths_createdByUserId_users_id"
	}),
	contentReviews: many(contentReviews),
	reports: many(reports),
	promptVersions: many(promptVersions),
	sessions: many(sessions),
	misconceptions: many(misconceptions),
	attempts: many(attempts),
	diagnoses: many(diagnoses),
	memberships: many(memberships),
	contentItems_createdBy: many(contentItems, {
		relationName: "contentItems_createdBy_users_id"
	}),
	contentItems_reviewedBy: many(contentItems, {
		relationName: "contentItems_reviewedBy_users_id"
	}),
	contentVersions: many(contentVersions),
	assignments: many(assignments),
	submissions_studentId: many(submissions, {
		relationName: "submissions_studentId_users_id"
	}),
	submissions_gradedBy: many(submissions, {
		relationName: "submissions_gradedBy_users_id"
	}),
	orders: many(orders),
	subscriptions: many(subscriptions),
	entitlements: many(entitlements),
	usageLedgers: many(usageLedger),
	aiRuns: many(aiRuns),
	jobs: many(jobs),
	lessonProgresses: many(lessonProgress),
	idempotencyKeys: many(idempotencyKeys),
	aiFeedbacks: many(aiFeedback),
	paymentEvents: many(paymentEvents),
	attemptAnnotations: many(attemptAnnotations),
	learningSessions: many(learningSessions),
	classMembers: many(classMembers),
	masteries: many(mastery),
}));

export const orgsRelations = relations(orgs, ({many}) => ({
	studentCredentials: many(studentCredentials),
	invitations: many(invitations),
	guardianLinks: many(guardianLinks),
	consents: many(consents),
	questions: many(questions),
	learningPaths: many(learningPaths),
	contentReviews: many(contentReviews),
	reports: many(reports),
	sessions: many(sessions),
	misconceptions: many(misconceptions),
	attempts: many(attempts),
	diagnoses: many(diagnoses),
	assets: many(assets),
	memberships: many(memberships),
	contentItems: many(contentItems),
	classes: many(classes),
	assignments: many(assignments),
	submissions: many(submissions),
	orders: many(orders),
	subscriptions: many(subscriptions),
	entitlements: many(entitlements),
	usageLedgers: many(usageLedger),
	aiRuns: many(aiRuns),
	jobs: many(jobs),
	lessonProgresses: many(lessonProgress),
	openmaicOwnerBindings: many(openmaicOwnerBindings),
	idempotencyKeys: many(idempotencyKeys),
	paymentEvents: many(paymentEvents),
	attemptAnnotations: many(attemptAnnotations),
	learningSessions: many(learningSessions),
	masteries: many(mastery),
}));

export const invitationsRelations = relations(invitations, ({one}) => ({
	org: one(orgs, {
		fields: [invitations.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [invitations.invitedBy],
		references: [users.id]
	}),
}));

export const guardianLinksRelations = relations(guardianLinks, ({one}) => ({
	user_guardianUserId: one(users, {
		fields: [guardianLinks.guardianUserId],
		references: [users.id],
		relationName: "guardianLinks_guardianUserId_users_id"
	}),
	user_studentUserId: one(users, {
		fields: [guardianLinks.studentUserId],
		references: [users.id],
		relationName: "guardianLinks_studentUserId_users_id"
	}),
	org: one(orgs, {
		fields: [guardianLinks.orgId],
		references: [orgs.id]
	}),
	consent: one(consents, {
		fields: [guardianLinks.consentId],
		references: [consents.id]
	}),
}));

export const consentsRelations = relations(consents, ({one, many}) => ({
	guardianLinks: many(guardianLinks),
	user_userId: one(users, {
		fields: [consents.userId],
		references: [users.id],
		relationName: "consents_userId_users_id"
	}),
	user_subjectUserId: one(users, {
		fields: [consents.subjectUserId],
		references: [users.id],
		relationName: "consents_subjectUserId_users_id"
	}),
	org: one(orgs, {
		fields: [consents.orgId],
		references: [orgs.id]
	}),
}));

export const questionsRelations = relations(questions, ({one, many}) => ({
	org: one(orgs, {
		fields: [questions.ownerOrgId],
		references: [orgs.id]
	}),
	user_creatorUserId: one(users, {
		fields: [questions.creatorUserId],
		references: [users.id],
		relationName: "questions_creatorUserId_users_id"
	}),
	subject: one(subjects, {
		fields: [questions.subjectId],
		references: [subjects.id]
	}),
	user_verifiedBy: one(users, {
		fields: [questions.verifiedBy],
		references: [users.id],
		relationName: "questions_verifiedBy_users_id"
	}),
	attempts: many(attempts),
	questionKnowledgePoints: many(questionKnowledgePoints),
	assignmentQuestions: many(assignmentQuestions),
}));

export const subjectsRelations = relations(subjects, ({many}) => ({
	questions: many(questions),
	learningPaths: many(learningPaths),
	knowledgePoints: many(knowledgePoints),
	curriculumStandards: many(curriculumStandards),
	contentItems: many(contentItems),
	classes: many(classes),
}));

export const learningPathsRelations = relations(learningPaths, ({one, many}) => ({
	org: one(orgs, {
		fields: [learningPaths.orgId],
		references: [orgs.id]
	}),
	user_userId: one(users, {
		fields: [learningPaths.userId],
		references: [users.id],
		relationName: "learningPaths_userId_users_id"
	}),
	subject: one(subjects, {
		fields: [learningPaths.subjectId],
		references: [subjects.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [learningPaths.targetKpId],
		references: [knowledgePoints.id]
	}),
	user_createdByUserId: one(users, {
		fields: [learningPaths.createdByUserId],
		references: [users.id],
		relationName: "learningPaths_createdByUserId_users_id"
	}),
	learningPathItems: many(learningPathItems),
}));

export const knowledgePointsRelations = relations(knowledgePoints, ({one, many}) => ({
	learningPaths: many(learningPaths),
	learningPathItems: many(learningPathItems),
	subject: one(subjects, {
		fields: [knowledgePoints.subjectId],
		references: [subjects.id]
	}),
	prerequisiteEdges_topicId: many(prerequisiteEdges, {
		relationName: "prerequisiteEdges_topicId_knowledgePoints_id"
	}),
	prerequisiteEdges_prerequisiteId: many(prerequisiteEdges, {
		relationName: "prerequisiteEdges_prerequisiteId_knowledgePoints_id"
	}),
	misconceptions: many(misconceptions),
	diagnoses_targetKpId: many(diagnoses, {
		relationName: "diagnoses_targetKpId_knowledgePoints_id"
	}),
	diagnoses_rootKpId: many(diagnoses, {
		relationName: "diagnoses_rootKpId_knowledgePoints_id"
	}),
	contentKnowledgePoints: many(contentKnowledgePoints),
	kpStandards: many(kpStandards),
	questionKnowledgePoints: many(questionKnowledgePoints),
	diagnosisAttempts: many(diagnosisAttempts),
	masteries: many(mastery),
}));

export const learningPathItemsRelations = relations(learningPathItems, ({one}) => ({
	learningPath: one(learningPaths, {
		fields: [learningPathItems.pathId],
		references: [learningPaths.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [learningPathItems.knowledgePointId],
		references: [knowledgePoints.id]
	}),
	contentVersion: one(contentVersions, {
		fields: [learningPathItems.lessonVersionId],
		references: [contentVersions.id]
	}),
}));

export const contentVersionsRelations = relations(contentVersions, ({one, many}) => ({
	learningPathItems: many(learningPathItems),
	contentReviews_contentVersionId: many(contentReviews, {
		relationName: "contentReviews_contentVersionId_contentVersions_id"
	}),
	contentReviews_contentItemId: many(contentReviews, {
		relationName: "contentReviews_contentItemId_contentVersions_id"
	}),
	contentItems: many(contentItems, {
		relationName: "contentItems_publishedVersionId_contentVersions_id"
	}),
	contentItem: one(contentItems, {
		fields: [contentVersions.contentItemId],
		references: [contentItems.id],
		relationName: "contentVersions_contentItemId_contentItems_id"
	}),
	user: one(users, {
		fields: [contentVersions.createdBy],
		references: [users.id]
	}),
	assignments: many(assignments),
	lessonProgresses: many(lessonProgress),
	learningSessions: many(learningSessions),
}));

export const lessonsRelations = relations(lessons, ({one, many}) => ({
	contentItem: one(contentItems, {
		fields: [lessons.contentItemId],
		references: [contentItems.id]
	}),
	lessonBlocks: many(lessonBlocks),
	lessonProgresses: many(lessonProgress),
	learningSessions: many(learningSessions),
}));

export const contentItemsRelations = relations(contentItems, ({one, many}) => ({
	lessons: many(lessons),
	contentReviews_contentItemId: many(contentReviews, {
		relationName: "contentReviews_contentItemId_contentItems_id"
	}),
	contentReviews_orgId: many(contentReviews, {
		relationName: "contentReviews_orgId_contentItems_id"
	}),
	org: one(orgs, {
		fields: [contentItems.ownerOrgId],
		references: [orgs.id]
	}),
	subject: one(subjects, {
		fields: [contentItems.subjectId],
		references: [subjects.id]
	}),
	user_createdBy: one(users, {
		fields: [contentItems.createdBy],
		references: [users.id],
		relationName: "contentItems_createdBy_users_id"
	}),
	user_reviewedBy: one(users, {
		fields: [contentItems.reviewedBy],
		references: [users.id],
		relationName: "contentItems_reviewedBy_users_id"
	}),
	contentVersion: one(contentVersions, {
		fields: [contentItems.publishedVersionId],
		references: [contentVersions.id],
		relationName: "contentItems_publishedVersionId_contentVersions_id"
	}),
	contentVersions: many(contentVersions, {
		relationName: "contentVersions_contentItemId_contentItems_id"
	}),
	assignments: many(assignments),
	externalRefs: many(externalRefs),
	contentKnowledgePoints: many(contentKnowledgePoints),
}));

export const lessonBlocksRelations = relations(lessonBlocks, ({one}) => ({
	lesson: one(lessons, {
		fields: [lessonBlocks.lessonId],
		references: [lessons.id]
	}),
	asset: one(assets, {
		fields: [lessonBlocks.assetId],
		references: [assets.id]
	}),
}));

export const assetsRelations = relations(assets, ({one, many}) => ({
	lessonBlocks: many(lessonBlocks),
	org: one(orgs, {
		fields: [assets.orgId],
		references: [orgs.id]
	}),
}));

export const contentReviewsRelations = relations(contentReviews, ({one}) => ({
	org: one(orgs, {
		fields: [contentReviews.orgId],
		references: [orgs.id]
	}),
	contentItem_contentItemId: one(contentItems, {
		fields: [contentReviews.contentItemId],
		references: [contentItems.id],
		relationName: "contentReviews_contentItemId_contentItems_id"
	}),
	contentVersion_contentVersionId: one(contentVersions, {
		fields: [contentReviews.contentVersionId],
		references: [contentVersions.id],
		relationName: "contentReviews_contentVersionId_contentVersions_id"
	}),
	user: one(users, {
		fields: [contentReviews.reviewerId],
		references: [users.id]
	}),
	contentVersion_contentItemId: one(contentVersions, {
		fields: [contentReviews.contentItemId],
		references: [contentVersions.id],
		relationName: "contentReviews_contentItemId_contentVersions_id"
	}),
	contentItem_orgId: one(contentItems, {
		fields: [contentReviews.orgId],
		references: [contentItems.id],
		relationName: "contentReviews_orgId_contentItems_id"
	}),
}));

export const reportsRelations = relations(reports, ({one}) => ({
	org: one(orgs, {
		fields: [reports.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [reports.userId],
		references: [users.id]
	}),
	class: one(classes, {
		fields: [reports.classId],
		references: [classes.id]
	}),
}));

export const classesRelations = relations(classes, ({one, many}) => ({
	reports: many(reports),
	org: one(orgs, {
		fields: [classes.orgId],
		references: [orgs.id]
	}),
	subject: one(subjects, {
		fields: [classes.subjectId],
		references: [subjects.id]
	}),
	assignments: many(assignments),
	classMembers: many(classMembers),
}));

export const promptVersionsRelations = relations(promptVersions, ({one, many}) => ({
	user: one(users, {
		fields: [promptVersions.createdBy],
		references: [users.id]
	}),
	aiRuns: many(aiRuns),
	evalRuns: many(evalRuns),
}));

export const prerequisiteEdgesRelations = relations(prerequisiteEdges, ({one}) => ({
	knowledgePoint_topicId: one(knowledgePoints, {
		fields: [prerequisiteEdges.topicId],
		references: [knowledgePoints.id],
		relationName: "prerequisiteEdges_topicId_knowledgePoints_id"
	}),
	knowledgePoint_prerequisiteId: one(knowledgePoints, {
		fields: [prerequisiteEdges.prerequisiteId],
		references: [knowledgePoints.id],
		relationName: "prerequisiteEdges_prerequisiteId_knowledgePoints_id"
	}),
}));

export const sessionsRelations = relations(sessions, ({one}) => ({
	user: one(users, {
		fields: [sessions.userId],
		references: [users.id]
	}),
	org: one(orgs, {
		fields: [sessions.activeOrgId],
		references: [orgs.id]
	}),
}));

export const misconceptionsRelations = relations(misconceptions, ({one}) => ({
	org: one(orgs, {
		fields: [misconceptions.orgId],
		references: [orgs.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [misconceptions.knowledgePointId],
		references: [knowledgePoints.id]
	}),
	user: one(users, {
		fields: [misconceptions.verifiedBy],
		references: [users.id]
	}),
}));

export const attemptsRelations = relations(attempts, ({one, many}) => ({
	org: one(orgs, {
		fields: [attempts.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [attempts.userId],
		references: [users.id]
	}),
	question: one(questions, {
		fields: [attempts.questionId],
		references: [questions.id]
	}),
	assignment: one(assignments, {
		fields: [attempts.assignmentId],
		references: [assignments.id]
	}),
	attemptAnnotations: many(attemptAnnotations),
	diagnosisAttempts: many(diagnosisAttempts),
}));

export const assignmentsRelations = relations(assignments, ({one, many}) => ({
	attempts: many(attempts),
	org: one(orgs, {
		fields: [assignments.orgId],
		references: [orgs.id]
	}),
	class: one(classes, {
		fields: [assignments.classId],
		references: [classes.id]
	}),
	contentItem: one(contentItems, {
		fields: [assignments.contentItemId],
		references: [contentItems.id]
	}),
	user: one(users, {
		fields: [assignments.createdBy],
		references: [users.id]
	}),
	contentVersion: one(contentVersions, {
		fields: [assignments.contentItemId],
		references: [contentVersions.id]
	}),
	submissions: many(submissions),
	assignmentQuestions: many(assignmentQuestions),
}));

export const diagnosesRelations = relations(diagnoses, ({one, many}) => ({
	org: one(orgs, {
		fields: [diagnoses.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [diagnoses.userId],
		references: [users.id]
	}),
	knowledgePoint_targetKpId: one(knowledgePoints, {
		fields: [diagnoses.targetKpId],
		references: [knowledgePoints.id],
		relationName: "diagnoses_targetKpId_knowledgePoints_id"
	}),
	knowledgePoint_rootKpId: one(knowledgePoints, {
		fields: [diagnoses.rootKpId],
		references: [knowledgePoints.id],
		relationName: "diagnoses_rootKpId_knowledgePoints_id"
	}),
	aiRun: one(aiRuns, {
		fields: [diagnoses.modelRunId],
		references: [aiRuns.id]
	}),
	diagnosisAttempts: many(diagnosisAttempts),
}));

export const aiRunsRelations = relations(aiRuns, ({one, many}) => ({
	diagnoses: many(diagnoses),
	org: one(orgs, {
		fields: [aiRuns.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [aiRuns.userId],
		references: [users.id]
	}),
	promptVersion: one(promptVersions, {
		fields: [aiRuns.promptVersionId],
		references: [promptVersions.id]
	}),
	aiFeedbacks: many(aiFeedback),
}));

export const curriculumStandardsRelations = relations(curriculumStandards, ({one, many}) => ({
	subject: one(subjects, {
		fields: [curriculumStandards.subjectId],
		references: [subjects.id]
	}),
	kpStandards: many(kpStandards),
}));

export const membershipsRelations = relations(memberships, ({one}) => ({
	org: one(orgs, {
		fields: [memberships.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [memberships.userId],
		references: [users.id]
	}),
}));

export const submissionsRelations = relations(submissions, ({one}) => ({
	org: one(orgs, {
		fields: [submissions.orgId],
		references: [orgs.id]
	}),
	assignment: one(assignments, {
		fields: [submissions.assignmentId],
		references: [assignments.id]
	}),
	user_studentId: one(users, {
		fields: [submissions.studentId],
		references: [users.id],
		relationName: "submissions_studentId_users_id"
	}),
	user_gradedBy: one(users, {
		fields: [submissions.gradedBy],
		references: [users.id],
		relationName: "submissions_gradedBy_users_id"
	}),
}));

export const ordersRelations = relations(orders, ({one, many}) => ({
	org: one(orgs, {
		fields: [orders.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [orders.userId],
		references: [users.id]
	}),
	plan: one(plans, {
		fields: [orders.planId],
		references: [plans.id]
	}),
	paymentEvents: many(paymentEvents),
}));

export const plansRelations = relations(plans, ({many}) => ({
	orders: many(orders),
	subscriptions: many(subscriptions),
}));

export const subscriptionsRelations = relations(subscriptions, ({one}) => ({
	org: one(orgs, {
		fields: [subscriptions.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [subscriptions.userId],
		references: [users.id]
	}),
	plan: one(plans, {
		fields: [subscriptions.planId],
		references: [plans.id]
	}),
}));

export const entitlementsRelations = relations(entitlements, ({one}) => ({
	org: one(orgs, {
		fields: [entitlements.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [entitlements.userId],
		references: [users.id]
	}),
}));

export const usageLedgerRelations = relations(usageLedger, ({one}) => ({
	org: one(orgs, {
		fields: [usageLedger.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [usageLedger.userId],
		references: [users.id]
	}),
}));

export const jobsRelations = relations(jobs, ({one}) => ({
	org: one(orgs, {
		fields: [jobs.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [jobs.createdBy],
		references: [users.id]
	}),
}));

export const lessonProgressRelations = relations(lessonProgress, ({one}) => ({
	org: one(orgs, {
		fields: [lessonProgress.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [lessonProgress.userId],
		references: [users.id]
	}),
	lesson: one(lessons, {
		fields: [lessonProgress.lessonId],
		references: [lessons.id]
	}),
	contentVersion: one(contentVersions, {
		fields: [lessonProgress.contentVersionId],
		references: [contentVersions.id]
	}),
}));

export const externalRefsRelations = relations(externalRefs, ({one}) => ({
	contentItem: one(contentItems, {
		fields: [externalRefs.contentItemId],
		references: [contentItems.id]
	}),
}));

export const openmaicOwnerBindingsRelations = relations(openmaicOwnerBindings, ({one}) => ({
	org: one(orgs, {
		fields: [openmaicOwnerBindings.orgId],
		references: [orgs.id]
	}),
}));

export const idempotencyKeysRelations = relations(idempotencyKeys, ({one}) => ({
	org: one(orgs, {
		fields: [idempotencyKeys.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [idempotencyKeys.userId],
		references: [users.id]
	}),
}));

export const aiFeedbackRelations = relations(aiFeedback, ({one}) => ({
	aiRun: one(aiRuns, {
		fields: [aiFeedback.aiRunId],
		references: [aiRuns.id]
	}),
	user: one(users, {
		fields: [aiFeedback.userId],
		references: [users.id]
	}),
}));

export const evalItemsRelations = relations(evalItems, ({one, many}) => ({
	evalDataset: one(evalDatasets, {
		fields: [evalItems.datasetId],
		references: [evalDatasets.id]
	}),
	evalResults: many(evalResults),
}));

export const evalDatasetsRelations = relations(evalDatasets, ({many}) => ({
	evalItems: many(evalItems),
	evalRuns: many(evalRuns),
}));

export const evalRunsRelations = relations(evalRuns, ({one, many}) => ({
	evalDataset: one(evalDatasets, {
		fields: [evalRuns.datasetId],
		references: [evalDatasets.id]
	}),
	promptVersion: one(promptVersions, {
		fields: [evalRuns.promptVersionId],
		references: [promptVersions.id]
	}),
	evalResults: many(evalResults),
}));

export const evalResultsRelations = relations(evalResults, ({one}) => ({
	evalRun: one(evalRuns, {
		fields: [evalResults.runId],
		references: [evalRuns.id]
	}),
	evalItem: one(evalItems, {
		fields: [evalResults.itemId],
		references: [evalItems.id]
	}),
}));

export const paymentEventsRelations = relations(paymentEvents, ({one}) => ({
	org: one(orgs, {
		fields: [paymentEvents.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [paymentEvents.userId],
		references: [users.id]
	}),
	order: one(orders, {
		fields: [paymentEvents.orderId],
		references: [orders.id]
	}),
}));

export const attemptAnnotationsRelations = relations(attemptAnnotations, ({one}) => ({
	org: one(orgs, {
		fields: [attemptAnnotations.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [attemptAnnotations.userId],
		references: [users.id]
	}),
	attempt: one(attempts, {
		fields: [attemptAnnotations.attemptId],
		references: [attempts.id]
	}),
}));

export const learningSessionsRelations = relations(learningSessions, ({one}) => ({
	org: one(orgs, {
		fields: [learningSessions.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [learningSessions.userId],
		references: [users.id]
	}),
	lesson: one(lessons, {
		fields: [learningSessions.lessonId],
		references: [lessons.id]
	}),
	contentVersion: one(contentVersions, {
		fields: [learningSessions.contentVersionId],
		references: [contentVersions.id]
	}),
}));

export const contentKnowledgePointsRelations = relations(contentKnowledgePoints, ({one}) => ({
	contentItem: one(contentItems, {
		fields: [contentKnowledgePoints.contentId],
		references: [contentItems.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [contentKnowledgePoints.knowledgePointId],
		references: [knowledgePoints.id]
	}),
}));

export const kpStandardsRelations = relations(kpStandards, ({one}) => ({
	knowledgePoint: one(knowledgePoints, {
		fields: [kpStandards.knowledgePointId],
		references: [knowledgePoints.id]
	}),
	curriculumStandard: one(curriculumStandards, {
		fields: [kpStandards.standardId],
		references: [curriculumStandards.id]
	}),
}));

export const questionKnowledgePointsRelations = relations(questionKnowledgePoints, ({one}) => ({
	question: one(questions, {
		fields: [questionKnowledgePoints.questionId],
		references: [questions.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [questionKnowledgePoints.knowledgePointId],
		references: [knowledgePoints.id]
	}),
}));

export const diagnosisAttemptsRelations = relations(diagnosisAttempts, ({one}) => ({
	diagnosis: one(diagnoses, {
		fields: [diagnosisAttempts.diagnosisId],
		references: [diagnoses.id]
	}),
	attempt: one(attempts, {
		fields: [diagnosisAttempts.attemptId],
		references: [attempts.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [diagnosisAttempts.knowledgePointId],
		references: [knowledgePoints.id]
	}),
}));

export const classMembersRelations = relations(classMembers, ({one}) => ({
	class: one(classes, {
		fields: [classMembers.classId],
		references: [classes.id]
	}),
	user: one(users, {
		fields: [classMembers.userId],
		references: [users.id]
	}),
}));

export const assignmentQuestionsRelations = relations(assignmentQuestions, ({one}) => ({
	assignment: one(assignments, {
		fields: [assignmentQuestions.assignmentId],
		references: [assignments.id]
	}),
	question: one(questions, {
		fields: [assignmentQuestions.questionId],
		references: [questions.id]
	}),
}));

export const masterySnapshotsRelations = relations(masterySnapshots, ({one}) => ({
	mastery: one(mastery, {
		fields: [masterySnapshots.orgId],
		references: [mastery.orgId]
	}),
}));

export const masteryRelations = relations(mastery, ({one, many}) => ({
	masterySnapshots: many(masterySnapshots),
	org: one(orgs, {
		fields: [mastery.orgId],
		references: [orgs.id]
	}),
	user: one(users, {
		fields: [mastery.userId],
		references: [users.id]
	}),
	knowledgePoint: one(knowledgePoints, {
		fields: [mastery.knowledgePointId],
		references: [knowledgePoints.id]
	}),
}));