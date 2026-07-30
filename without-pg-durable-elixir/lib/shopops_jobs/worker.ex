defmodule ShopopsJobs.Worker do
  use GenServer
  require Logger

  alias ShopopsJobs.{Db, Handlers}

  def start_link(opts \\ []) do
    GenServer.start_link(__MODULE__, opts, name: __MODULE__)
  end

  @impl true
  def init(_opts) do
    schedule()
    {:ok, %{worker_id: "elixir-#{System.pid()}"}}
  end

  @impl true
  def handle_info(:tick, state) do
    try do
      claim_and_run(state.worker_id)
      resume_waiting()
    rescue
      e -> Logger.error("worker tick failed: #{Exception.message(e)}")
    end

    schedule()
    {:noreply, state}
  end

  defp schedule, do: Process.send_after(self(), :tick, 500)

  defp claim_and_run(worker_id) do
    case Db.query!("""
         UPDATE job_queue
         SET status = 'running', locked_at = now(), locked_by = $1, updated_at = now()
         WHERE id = (
           SELECT id FROM job_queue
           WHERE status = 'pending'
           ORDER BY created_at
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         RETURNING id, feature, payload
         """, [worker_id]) do
      %{rows: [[id, feature, payload]]} ->
        payload = decode(payload)

        try do
          case Handlers.run(feature, payload) do
            {:waiting, result} ->
              Db.query!(
                """
                UPDATE job_queue
                SET status = 'waiting_signal', result = $2::jsonb, updated_at = now(),
                    locked_at = NULL, locked_by = NULL
                WHERE id = $1
                """,
                [id, Jason.encode!(result)]
              )

            result ->
              Db.query!(
                """
                UPDATE job_queue
                SET status = 'completed', result = $2::jsonb, updated_at = now(),
                    locked_at = NULL, locked_by = NULL
                WHERE id = $1
                """,
                [id, Jason.encode!(result)]
              )
          end
        rescue
          e ->
            Db.query!(
              """
              UPDATE job_queue
              SET status = 'failed', error = $2, updated_at = now(),
                  locked_at = NULL, locked_by = NULL
              WHERE id = $1
              """,
              [id, Exception.message(e)]
            )
        end

      _ ->
        :ok
    end
  end

  defp resume_waiting do
    case Db.query!("""
         SELECT j.id, j.feature, j.payload, s.payload
         FROM job_queue j
         JOIN job_signals s ON s.job_id = j.id
         WHERE j.status = 'waiting_signal'
         LIMIT 5
         """) do
      %{rows: rows} ->
        Enum.each(rows, fn [id, feature, payload, signal_payload] ->
          result =
            Handlers.complete_signal(feature, decode(payload), decode(signal_payload) || %{})

          Db.query!(
            """
            UPDATE job_queue
            SET status = 'completed', result = $2::jsonb, updated_at = now()
            WHERE id = $1
            """,
            [id, Jason.encode!(result)]
          )
        end)

      _ ->
        :ok
    end
  end

  defp decode(nil), do: %{}
  defp decode(map) when is_map(map), do: stringify_keys(map)

  defp decode(bin) when is_binary(bin) do
    case Jason.decode(bin) do
      {:ok, map} when is_map(map) -> map
      _ -> %{}
    end
  end

  defp stringify_keys(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
