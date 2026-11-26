from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Header
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel

from src.agent.task.executor.subscription import AgentTaskSubscription
from src.agent.task.runtime_manager import AgentTaskRuntimeRef
from src.agent.types import AgentEvent
from src.schemas.tasks import runtime as task_runtime_schemas

from ...dependencies import AgentTaskExecutorDep


class ContinueTaskBody(BaseModel):
    # to ensure that the agent_id for the target task is not None
    agent_id: int

task_stream_router = APIRouter(tags=["task"])


async def subscribe_to_task(
    task_type: task_runtime_schemas.TaskType,
    task_id: int,
    body: ContinueTaskBody,
    executor: AgentTaskExecutorDep,
    last_event_id: int | None = Header(default=None),
) -> AsyncIterator[AgentTaskSubscription]:
    task_ref = AgentTaskRuntimeRef(task_type, task_id, body.agent_id)
    subscription = await executor.get_or_subscribe(task_ref, last_event_id)
    try:
        yield subscription
    finally:
        subscription.unsubscribe()


@task_stream_router.get("/runnings", response_model=list[int])
async def get_running_tasks(executor: AgentTaskExecutorDep):
    return executor.get_running_ids(task_runtime_schemas.TaskType.TASK)

@task_stream_router.post(
    "/{task_type}/{task_id}/continue",
    tags=["stream"],
    responses={200: {"model": AgentEvent}},
    response_class=EventSourceResponse,
)
async def continue_task(
    subscription: Annotated[AgentTaskSubscription, Depends(subscribe_to_task)]):
    async for revision_event in subscription:
        yield ServerSentEvent(
            data=revision_event.event,
            id=str(revision_event.revision),
        )
