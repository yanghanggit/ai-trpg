ALTER TABLE "agent_memories" ADD COLUMN "opening_kinds" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint

-- 回填：已经写过的开场注入要记到行上。
-- 不记的话，下一次推动会把它当成「还没开场」，压缩过的局会再开场一次——正是这一列要修的问题。
-- 压缩过的开场只活在 compacted_memory 的 payload 里，所以消息表与压缩树两处都要找。
UPDATE "agent_memories" AS m
SET "opening_kinds" = sub.kinds
FROM (
  SELECT memory_id, array_agg(DISTINCT kind) AS kinds
  FROM (
    SELECT memory_id, metadata ->> 'kind' AS kind
    FROM "agent_memory_messages"
    WHERE metadata ->> 'kind' IN ('stage_opening_snapshot', 'stage_opening_briefing')
    UNION
    SELECT memory_id, 'stage_opening_snapshot'
    FROM "agent_memory_messages"
    WHERE metadata ->> 'kind' = 'compacted_memory'
      AND metadata @? '$.**.kind ? (@ == "stage_opening_snapshot")'
    UNION
    SELECT memory_id, 'stage_opening_briefing'
    FROM "agent_memory_messages"
    WHERE metadata ->> 'kind' = 'compacted_memory'
      AND metadata @? '$.**.kind ? (@ == "stage_opening_briefing")'
  ) AS found
  GROUP BY memory_id
) AS sub
WHERE m.id = sub.memory_id;
