export const maxRecordingSeconds = 60
export const recordingSampleRate = 16000
export const maxAudioBytes = 44 + recordingSampleRate * 2 * maxRecordingSeconds
export const maxFeedbackLength = 3500
export const maxFeedbackTitle = 100
export const maxFeedbackDrafts = 5
export const feedbackKinds = ['bug', 'feature']
export const feedbackVerdicts = ['ready', 'review', 'likely-closed']
