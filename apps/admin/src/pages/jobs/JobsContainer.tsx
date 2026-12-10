import { useState } from "react";
import { useNavigate } from "react-router";
import { describeApiError } from "../../api/describeApiError";
import { cancelJob, useActiveJobs } from "../../features/games/jobs";
import JobsPage from "./JobsPage";
import type { JobsData } from "./types";

/** 取数与撤销都在这里；`JobsPage` 只渲染。 */
export default function JobsContainer() {
  const navigate = useNavigate();
  const jobs = useActiveJobs();

  const [busyJobId, setBusyJobId] = useState<string>();
  const [actionNote, setActionNote] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  const data: JobsData = {
    jobs: jobs.data,
    jobsError: jobs.isError ? describeApiError(jobs.error) : undefined,
    ...(busyJobId === undefined ? {} : { busyJobId }),
    ...(actionNote === undefined ? {} : { actionNote }),
    ...(actionError === undefined ? {} : { actionError }),
  };

  return (
    <JobsPage
      data={data}
      onRefresh={() => void jobs.refetch()}
      onOpenGame={(slug) => navigate(`/g/${encodeURIComponent(slug)}`)}
      onCancel={(game, jobId) => {
        setBusyJobId(jobId);
        setActionError(undefined);
        setActionNote(undefined);
        void (async () => {
          try {
            const { outcome } = await cancelJob(game, jobId);
            // `canceled` 是当场撤掉了，`requested` 是「已请求，到了检查点才停」——两种都说清楚。
            setActionNote(
              outcome === "canceled"
                ? `已撤销 ${jobId.slice(0, 8)}（排队中，链已释放）`
                : `已请求撤销 ${jobId.slice(0, 8)}：执行中的作业在落账前的检查点停下`,
            );
            await jobs.refetch();
          } catch (caught) {
            setActionError(describeApiError(caught));
          } finally {
            setBusyJobId(undefined);
          }
        })();
      }}
    />
  );
}
