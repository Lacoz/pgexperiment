defmodule ShopopsDurable.Durable do
  alias ShopopsDurable.Db

  def ensure_api_jobs! do
    Db.query!("""
    CREATE TABLE IF NOT EXISTS api_jobs (
      id TEXT PRIMARY KEY,
      feature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      result JSONB,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """)
  end

  def wait_ready!(attempts \\ 30) do
    Enum.reduce_while(1..attempts, :ok, fn _, _ ->
      try do
        Db.query!("SELECT df.start($$SELECT 1$$)")
        {:halt, :ok}
      rescue
        e ->
          msg = Exception.message(e)

          if String.contains?(msg, "not yet initialized") or String.contains?(msg, "does not exist") do
            Process.sleep(1000)
            {:cont, :ok}
          else
            Process.sleep(1000)
            {:cont, :ok}
          end
      end
    end)
  end

  def start!(fut_expr, feature, label \\ nil) do
    sql =
      if label do
        "SELECT df.start(#{fut_expr}, '#{escape(label)}') AS id"
      else
        "SELECT df.start(#{fut_expr}) AS id"
      end

    id =
      Enum.reduce_while(1..20, nil, fn _, _ ->
        try do
          %{rows: [[id]]} = Db.query!(sql)
          {:halt, id}
        rescue
          e ->
            if String.contains?(Exception.message(e), "not yet initialized") do
              Process.sleep(1000)
              {:cont, nil}
            else
              reraise e, __STACKTRACE__
            end
        end
      end)

    Db.query!(
      "INSERT INTO api_jobs (id, feature, status) VALUES ($1, $2, 'pending') ON CONFLICT DO NOTHING",
      [id, feature]
    )

    %{jobId: id, status: "pending"}
  end

  def signal!(id, name, payload) when is_map(payload) do
    data = Jason.encode!(payload)

    Db.query!("SELECT df.signal($1::text, $2::text, $3::text)", [
      id,
      name,
      data
    ])

    :ok
  end

  def cancel!(id, reason \\ "cancelled") do
    Db.query!("SELECT df.cancel($1, $2)", [id, reason])
    :ok
  end

  def get_job(id) do
    case Db.query!("SELECT id, feature, status, result, error FROM api_jobs WHERE id = $1", [id]) do
      %{rows: []} ->
        nil

      %{rows: [[id, feature, _status, result, error]]} ->
        sync_job(id, feature, result, error)
    end
  end

  defp sync_job(id, feature, prev_result, _prev_error) do
    status = map_status(df_status(id))

    status =
      if status in ["running", "pending"] and signal_waiting?(id) do
        "waiting_signal"
      else
        status
      end

    {result, error} =
      case status do
        "completed" ->
          {enrich(feature, unwrap(df_result(id))), nil}

        "failed" ->
          {unwrap(df_result(id)), "durable function failed"}

        "waiting_signal" ->
          {decode_json(prev_result) || %{"waiting" => true}, nil}

        _ ->
          {nil, nil}
      end

    Db.query!(
      """
      UPDATE api_jobs
      SET status = $2, result = $3::jsonb, error = $4, updated_at = now()
      WHERE id = $1
      """,
      [id, status, encode_json(result), error]
    )

    %{
      id: id,
      feature: feature,
      status: status,
      result: result,
      error: error
    }
  end

  defp signal_waiting?(id) do
    case Db.query!(
           """
           SELECT 1 FROM df.nodes
           WHERE instance_id = $1 AND node_type = 'SIGNAL' AND status = 'running'
           LIMIT 1
           """,
           [id]
         ) do
      %{rows: [_ | _]} -> true
      _ -> false
    end
  end

  defp df_status(id) do
    case Db.query!("SELECT df.status($1)", [id]) do
      %{rows: [[s]]} -> s
      _ -> nil
    end
  end

  defp df_result(id) do
    case Db.query!("SELECT df.result($1)", [id]) do
      %{rows: [[r]]} -> r
      _ -> nil
    end
  end

  defp map_status(nil), do: "pending"

  defp map_status(s) when is_binary(s) do
    lower = String.downcase(s)

    cond do
      String.contains?(lower, "complete") or lower == "succeeded" -> "completed"
      String.contains?(lower, "fail") -> "failed"
      String.contains?(lower, "cancel") -> "cancelled"
      String.contains?(lower, "wait") -> "waiting_signal"
      String.contains?(lower, "run") -> "running"
      true -> lower
    end
  end

  defp unwrap(raw) when is_binary(raw) do
    case Jason.decode(raw) do
      {:ok, v} -> unwrap(v)
      _ -> raw
    end
  end

  defp unwrap(%{"rows" => [row | _]}) when is_map(row) do
    case Map.values(row) do
      [v] when is_map(v) -> v
      _ -> row
    end
  end

  defp unwrap(other), do: other

  defp enrich("parallel-aggregation", _) do
    case Db.query!(
           "SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1"
         ) do
      %{rows: [[c, o, r]], columns: cols} -> row_to_map(cols, [c, o, r])
      _ -> %{}
    end
  end

  defp enrich("etl-pipeline", _) do
    %{rows: [[staged]]} = Db.query!("SELECT count(*)::int FROM staging_orders")
    %{rows: [[transformed]]} = Db.query!("SELECT count(*)::int FROM transformed_orders")

    %{
      "staged" => staged,
      "transformed" => transformed,
      "loaded" => transformed
    }
  end

  defp enrich("queue-drain-loop", _) do
    %{rows: [[n]]} = Db.query!("SELECT count(*)::int FROM work_queue WHERE status = 'done'")
    %{"processed" => n}
  end

  defp enrich("bulk-per-row", _) do
    %{rows: [[total]]} = Db.query!("SELECT count(*)::int FROM bulk_items")
    %{rows: [[done]]} = Db.query!("SELECT count(*)::int FROM bulk_items WHERE status = 'done'")
    %{"requested" => total, "completed" => done}
  end

  defp enrich("inventory-reservation", _) do
    case Db.query!("SELECT sku, qty FROM inventory_reservations ORDER BY id DESC LIMIT 1") do
      %{rows: [[sku, qty]]} -> %{"sku" => sku, "reserved" => qty, "ok" => true}
      _ -> %{"sku" => "sku-apple", "reserved" => 0, "ok" => false}
    end
  end

  defp enrich(_, result), do: result

  defp row_to_map(cols, vals) do
    cols
    |> Enum.zip(vals)
    |> Map.new(fn {c, v} -> {to_string(c), v} end)
  end

  defp encode_json(nil), do: nil
  defp encode_json(v), do: Jason.encode!(v)

  defp decode_json(nil), do: nil
  defp decode_json(bin) when is_binary(bin) do
    case Jason.decode(bin) do
      {:ok, v} -> v
      _ -> nil
    end
  end

  defp decode_json(map) when is_map(map), do: map
  defp decode_json(_), do: nil

  defp escape(s), do: String.replace(s, "'", "''")
end
