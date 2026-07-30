defmodule ShopopsJobs.Jobs do
  alias ShopopsJobs.Db

  def create(feature, payload \\ %{}, status \\ "pending") do
    id =
      case feature do
        "parallel-aggregation" -> "para-"
        "human-approval" -> "appr-"
        "webhook-callback" -> "hook-"
        _ -> "job-"
      end <> short_id()

    payload_map = stringify(payload)

    result =
      if status == "waiting_signal" do
        base = %{"waiting" => true}

        case payload_map do
          %{"approvalId" => aid} -> Map.put(base, "approvalId", aid)
          _ -> base
        end
        |> Jason.encode!()
      else
        nil
      end

    Db.query!(
      """
      INSERT INTO job_queue (id, feature, payload, status, result)
      VALUES ($1, $2, $3::jsonb, $4, $5::jsonb)
      """,
      [id, feature, Jason.encode!(payload_map), status, result]
    )

    %{jobId: id, status: status}
  end

  def get(id) do
    case Db.query!(
           "SELECT id, feature, status, result, error FROM job_queue WHERE id = $1",
           [id]
         ) do
      %{rows: [[id, feature, status, result, error]]} ->
        %{
          id: id,
          feature: feature,
          status: status,
          result: decode(result),
          error: error
        }

      _ ->
        nil
    end
  end

  def signal(id, name, payload) do
    Db.query!(
      """
      INSERT INTO job_signals (job_id, signal_name, payload, received_at)
      VALUES ($1, $2, $3::jsonb, now())
      ON CONFLICT (job_id) DO UPDATE
      SET signal_name = EXCLUDED.signal_name,
          payload = EXCLUDED.payload,
          received_at = now()
      """,
      [id, name, Jason.encode!(stringify(payload))]
    )

    :ok
  end

  def cancel(id) do
    Db.query!(
      "UPDATE job_queue SET status = 'cancelled', updated_at = now() WHERE id = $1",
      [id]
    )

    :ok
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {to_string(k), v}
    end)
  end

  defp decode(nil), do: nil
  defp decode(map) when is_map(map), do: map

  defp decode(bin) when is_binary(bin) do
    case Jason.decode(bin) do
      {:ok, v} -> v
      _ -> nil
    end
  end

  defp short_id do
    :crypto.strong_rand_bytes(4) |> Base.encode16(case: :lower)
  end
end
