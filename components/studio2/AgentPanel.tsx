"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useStudioV2 } from "@/lib/studio/v2/store";
import { fileToStudioImage } from "@/lib/studio/image";
import { MarkdownText } from "./MarkdownText";
import type { ChatEntry } from "@/lib/studio/v2/agent-types";
import {
  answerAgentQuestion,
  sendAgentMessage,
  stopAgent,
} from "@/lib/studio/v2/agent-runner";

function ReasoningBlock({ entry }: { entry: ChatEntry }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (entry.streaming) setOpen(true);
  }, [entry.streaming]);
  return (
    <details
      className="v2-reasoning"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className="eyebrow">Thinking</span>
        {entry.streaming ? <span className="mono v2-reasoning-live">live</span> : null}
      </summary>
      <div className="v2-reasoning-body">{entry.reasoning}</div>
    </details>
  );
}

function statusLabel(status: string) {
  if (status === "thinking") return "Working";
  if (status === "paused") return "Waiting";
  if (status === "error") return "Needs attention";
  return "Ready";
}

const QUICK_PROMPTS = [
  {
    title: "2-link robot arm",
    detail: "Joints, drivers, URDF",
    prompt:
      "Build a 2-link robot arm with a base, upper arm and gripper. Use separate bodies, named dimensions, two revolute joints with limits, and shoulder_angle and elbow_angle drivers.",
  },
  {
    title: "NEMA 17 mount",
    detail: "Audited stepper plate",
    prompt:
      "Build a parametric NEMA 17 stepper mount: 56 mm plate, 31 mm motor hole spacing, 23 mm pilot bore, M3 clearance and four frame holes. Keep every dimension named.",
  },
  {
    title: "Inspect this model",
    detail: "Axes, errors, clearances",
    prompt:
      "Inspect the current assembly: check joint axes, intersections, compile errors and parameterization. Fix what you find and explain the changes.",
  },
  {
    title: "Lighthouse scene",
    detail: "Driven beacon",
    prompt:
      "Build a low-poly lighthouse on a rocky base with a rotating beacon. Keep parts separate, name every dimension, and add a beacon_angle driver.",
  },
];

const CONTEXT_PROMPTS = [
  {
    title: "Inspect this model",
    detail: "Axes, errors, clearances",
    prompt:
      "Inspect the current assembly: check joint axes, intersections, compile errors and parameterization. Fix what you find and explain the changes.",
  },
  {
    title: "Add a servo mount",
    detail: "SG90 / MG996 bracket",
    prompt:
      "Add a parametric SG90 servo bracket to this assembly. Use separate bodies, named dimensions, M3 clearance and a matching mounting pattern.",
  },
  {
    title: "Pose and export",
    detail: "Drivers → URDF",
    prompt:
      "Review the joints and drivers in this assembly. Pose the robot through a sensible test position, check the limits, then explain what the Robot URDF will contain.",
  },
  {
    title: "Simplify the model",
    detail: "Fewer parts, same intent",
    prompt:
      "Review this assembly for redundant parts and hardcoded dimensions. Propose a simpler parametric structure and apply the safe changes.",
  },
];

export function AgentPanel() {
  const chat = useStudioV2((state) => state.chat);
  const status = useStudioV2((state) => state.agentStatus);
  const activity = useStudioV2((state) => state.agentActivity);
  const pendingQuestion = useStudioV2((state) => state.pendingQuestion);
  const inspection = useStudioV2((state) => state.inspection);
  const steps = useStudioV2((state) => state.agentSteps);
  const budget = useStudioV2((state) => state.agentBudget);
  const error = useStudioV2((state) => state.agentError);
  const document = useStudioV2((state) => state.document);
  const selectedInstanceId = useStudioV2((state) => state.selectedInstanceId);
  const selectedDefinitionId = useStudioV2((state) => state.selectedDefinitionId);
  const selectedGroupId = useStudioV2((state) => state.selectedGroupId);
  const setNotice = useStudioV2((state) => state.setNotice);
  const referenceImages = useStudioV2((state) => state.referenceImages);
  const addReferenceImage = useStudioV2((state) => state.addReferenceImage);
  const removeReferenceImage = useStudioV2((state) => state.removeReferenceImage);
  const selectedName =
    document.instances.find((item) => item.id === selectedInstanceId)?.name ??
    document.definitions.find((item) => item.id === selectedDefinitionId)?.name ??
    document.groups.find((item) => item.id === selectedGroupId)?.name ??
    null;
  const hasModel = document.definitions.length > 0;
  const prompts = hasModel ? CONTEXT_PROMPTS : QUICK_PROMPTS;
  const lastUser = [...chat].reverse().find((entry) => entry.role === "user");
  const [draft, setDraft] = useState("");
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (status !== "thinking") {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);
  const messagesRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const imageRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);


  const attachImages = async (files: File[] | FileList | null) => {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      try {
        const image = await fileToStudioImage(file);
        if (addReferenceImage(image)) {
          setNotice("Reference view attached — describe what you want from it.");
        }
      } catch (attachError) {
        setNotice(attachError instanceof Error ? attachError.message : "Could not read that image.");
      }
    }
  };

  const scrollToBottom = () => {
    const node = messagesRef.current;
    if (!node) return;
    programmaticScrollRef.current = true;
    node.scrollTop = node.scrollHeight;
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
  };

  useEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [chat, status, inspection]);

  useEffect(() => {
    const node = messagesRef.current;
    const stream = streamRef.current;
    if (!node || !stream) return;
    const follow = () => {
      if (stickRef.current) scrollToBottom();
    };
    const observer = new ResizeObserver(follow);
    observer.observe(stream);
    follow();
    return () => observer.disconnect();
  }, []);

  const onMessagesScroll = () => {
    if (programmaticScrollRef.current) return;
    const node = messagesRef.current;
    if (!node) return;
    stickRef.current = node.scrollTop + node.clientHeight >= node.scrollHeight - 24;
  };

  useEffect(() => {
    const node = composerRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 260)}px`;
  }, [draft]);

  const send = () => {
    const text = draft.trim();
    if (!text && !referenceImages.length) return;
    if (pendingQuestion) {
      if (!text) {
        setNotice("Type an answer to the agent's question.");
        return;
      }
      setDraft("");
      void answerAgentQuestion(text);
      return;
    }
    if (status === "thinking") {
      setNotice("Stop the current turn first, then send a new message.");
      return;
    }
    setDraft("");
    stickRef.current = true;
    void sendAgentMessage(text, referenceImages);
  };

  return (
    <section className="v2-panel v2-agent v3-agent">
      <header className="v3-agent-head">
        <div className="v3-agent-identity">
          <span className={`v3-agent-orb ${status}`}>
            <Icon name="spark" size={14} />
          </span>
          <div>
            <strong>Cadgo Agent</strong>
            <span className="mono">DeepSeek V4.1 Flash</span>
          </div>
        </div>
        <div className="v3-agent-state">
          <span className={`v3-agent-pill ${status}`}>
            {statusLabel(status)}
            {status === "thinking" ? ` · ${elapsed}s` : ""}
          </span>
          <span className="mono">
            {budget > 0
              ? `${steps}/${budget} ${budget === 1 || steps === 1 ? "step" : "steps"}`
              : `${steps} ${steps === 1 ? "step" : "steps"}`}
          </span>
        </div>
      </header>

      <div className="v3-agent-context">
        <span className="v3-context-project" title={document.name}>
          <Icon name="cube" size={11} />
          {document.name}
        </span>
        {selectedName ? <span className="v3-context-selected">· {selectedName}</span> : null}
        <span className="v3-context-spacer" />
        <span className="mono">{document.definitions.length} parts</span>
      </div>

      <div className="v2-agent-messages" ref={messagesRef} onScroll={onMessagesScroll}>
        <div className="v2-agent-stream" ref={streamRef}>
        {!chat.length ? (
          <div className="v3-agent-empty">
            <span className="v3-empty-eyebrow">
              <Icon name="spark" size={12} /> {hasModel ? "Project context" : "Agent-first CAD"}
            </span>
            <h2>{hasModel ? "What should we change?" : "What are we building?"}</h2>
            <p>
              {hasModel
                ? `I can see ${document.definitions.length} part${document.definitions.length === 1 ? "" : "s"} and ${document.instances.length} instance${document.instances.length === 1 ? "" : "s"} in ${document.name}. Ask for a change, or pick a next step.`
                : "I plan the work, write parametric OpenSCAD, compile it locally in your browser, and keep every dimension editable. Pick a starting point or describe your own part."}
            </p>
            <div className="v3-prompt-grid">
              {prompts.map((item) => (
                <button
                  key={item.title}
                  className="v3-prompt-card"
                  onClick={() => {
                    setDraft(item.prompt);
                    window.requestAnimationFrame(() => composerRef.current?.focus());
                  }}
                >
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                  <Icon name="arrow" size={11} />
                </button>
              ))}
            </div>
            <p className="v3-agent-hint mono">
              {hasModel ? "Tip: select a part to scope the next change." : "Tip: select a part first to give me context."}
            </p>
          </div>
        ) : null}

        {chat.map((entry) => (
          <div className={`v2-agent-message ${entry.role}`} key={entry.id}>
            <div className="v2-agent-message-top">
              <span className="mono">{entry.role === "user" ? "You" : entry.role === "system" ? "Engine" : "Cadgo"}</span>
            </div>
            {entry.images?.length
              ? entry.images.map((image, index) => (
                  <img className="v2-agent-image" src={image} alt={`Reference ${index + 1}`} key={index} />
                ))
              : null}
            {entry.reasoning?.trim() ? <ReasoningBlock entry={entry} /> : null}
            {entry.role === "assistant" ? (
              <MarkdownText text={entry.text} />
            ) : (
              <p>{entry.text}</p>
            )}
            {entry.streaming ? <span className="v2-stream-caret" /> : null}
            {entry.sources?.length ? (
              <div className="v2-agent-sources">
                <span className="eyebrow">Sources</span>
                {entry.sources.map((source, index) => (
                  <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noreferrer">
                    <span>{source.title}</span>
                    <span className="mono">{source.host}</span>
                  </a>
                ))}
              </div>
            ) : null}
            {entry.note ? <span className="mono v2-agent-note">{entry.note}</span> : null}
          </div>
        ))}

        {inspection ? (
          <div className="v2-agent-inspection">
            <div className="v2-agent-inspection-head">
              <span className="eyebrow">Inspection</span>
              <a href={inspection.dataUrl} download="cadgo-inspection.jpg">
                Open sheet
              </a>
            </div>
            <a href={inspection.dataUrl} target="_blank" rel="noreferrer">
              <img
                src={inspection.dataUrl}
                alt="Assembly inspection sheet"
                onLoad={() => {
                  if (stickRef.current) scrollToBottom();
                }}
              />
            </a>
            <span className="mono">{inspection.views.join(" · ").toUpperCase()}</span>
          </div>
        ) : null}

        {pendingQuestion ? (
          <div className="v2-agent-question">
            <span className="eyebrow">{pendingQuestion.header ?? "Agent question"}</span>
            <p>{pendingQuestion.question}</p>
            {pendingQuestion.options.length ? (
              <div className="v2-agent-options">
                {pendingQuestion.options.map((option) => (
                  <button
                    key={option.label}
                    className="btn v2-small"
                    onClick={() => void answerAgentQuestion(option.label)}
                  >
                    {option.label}
                    {option.description ? <em>{option.description}</em> : null}
                  </button>
                ))}
              </div>
            ) : null}
            {pendingQuestion.allowCustom ? (
              <span className="mono v2-muted">Or type an answer below.</span>
            ) : null}
          </div>
        ) : null}

        {activity.length ? (
          <div className={`v3-agent-plan ${status === "thinking" ? "is-live" : ""}`}>
            <div className="v3-plan-head">
              <span className="eyebrow">Working plan</span>
              <span className="mono">{status === "thinking" ? "live" : `${steps} steps`}</span>
            </div>
            <div className="v3-plan-steps">
              {activity.slice(-6).map((line, index, lines) => (
                <div
                  key={`${line}-${index}`}
                  className={`v3-plan-step ${status === "thinking" && index === lines.length - 1 ? "is-live" : ""}`}
                >
                  <span className="v3-plan-marker" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="v2-agent-error">
            <Icon name="warning" size={11} />
            <span>{error}</span>
            <button
              className="chip"
              onClick={() => {
                if (/budget/i.test(error)) {
                  useStudioV2.setState({ agentBudget: budget + 40, agentError: null, agentStatus: "idle" });
                  setNotice("Agent budget extended by 40 steps.");
                } else if (lastUser) {
                  useStudioV2.setState({ agentError: null, agentStatus: "idle" });
                  void sendAgentMessage(lastUser.text);
                } else {
                  useStudioV2.setState({ agentError: null, agentStatus: "idle" });
                }
              }}
            >
              {/budget/i.test(error) ? "Extend +40" : lastUser ? "Retry" : "Dismiss"}
            </button>
          </div>
        ) : null}
        </div>
      </div>

      <div className="v2-agent-compose v3-agent-compose">
        {referenceImages.length ? (
          <div className="v2-agent-image-list">
            {referenceImages.map((image, index) => (
              <div className="v2-agent-image-preview" key={`${image.name}-${index}`}>
                <img src={image.dataUrl} alt={image.name} />
                <div>
                  <strong>{image.name}</strong>
                  <span className="mono">
                    {image.width}×{image.height} px
                  </span>
                </div>
                <button
                  className="v2-icon"
                  onClick={() => removeReferenceImage(index)}
                  aria-label="Remove reference image"
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="v2-agent-tools">
          <button
            className="v2-agent-tool"
            onClick={() => imageRef.current?.click()}
            title="Attach a reference image"
          >
            <Icon name="image" size={11} /> Image
          </button>
          <input
            ref={imageRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="studio-file-input"
            multiple
            onChange={(event) => {
              const files = event.target.files ? Array.from(event.target.files) : [];
              event.target.value = "";
              void attachImages(files);
            }}
          />
        </div>
        <textarea
          ref={composerRef}
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              send();
            }
          }}
          placeholder={
            pendingQuestion
              ? "Answer the agent…"
              : status === "thinking"
                ? "Agent is working — stop to redirect…"
                : referenceImages.length
                  ? "Describe what you want from the reference views…"
                  : hasModel
                    ? `Ask for a change to ${document.name}…`
                    : "Describe a part, an assembly, or a change…"
          }
        />
        <div className="v2-agent-actions">
          <span className="mono v2-muted">⌘↵ · {budget > 0 ? `${budget - steps} ${budget - steps === 1 ? "step" : "steps"} left` : `${steps} ${steps === 1 ? "step" : "steps"}`}</span>
          {status === "thinking" ? (
            <button className="v2-agent-stop" onClick={stopAgent}>
              Stop
            </button>
          ) : null}
          <button
            className="btn btn-primary v2-small"
            onClick={send}
            disabled={(!draft.trim() && !referenceImages.length) || status === "thinking"}
          >
            {pendingQuestion ? "Answer" : "Send"} <Icon name="arrow" size={11} />
          </button>
        </div>
      </div>
    </section>
  );
}
