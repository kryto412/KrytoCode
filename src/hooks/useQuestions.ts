import { useEffect, useState } from 'react';
import type { QuestionRequest } from '../types/ipc';

/** Questions the agent has asked the user, oldest first. */
export function useQuestions() {
  const [questions, setQuestions] = useState<QuestionRequest[]>([]);
  useEffect(() => {
    const api = window.krytocode?.agent;
    if (!api) return;
    const offAsk = api.onQuestion((request) => setQuestions((all) => [...all, request]));
    const offClosed = api.onQuestionClosed((id) => setQuestions((all) => all.filter((x) => x.id !== id)));
    return () => {
      offAsk();
      offClosed();
    };
  }, []);
  const answerQuestion = (id: string, answers: string[][] | null) => {
    setQuestions((all) => all.filter((x) => x.id !== id));
    void window.krytocode?.agent.answer(id, answers);
  };
  return { questions, answerQuestion };
}
