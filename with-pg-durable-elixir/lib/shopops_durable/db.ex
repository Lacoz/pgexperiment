defmodule ShopopsDurable.Db do
  def child_spec(_opts) do
    opts =
      parse_url(System.get_env("DATABASE_URL") || "postgres://postgres:secret@localhost:5437/postgres")
      |> Keyword.put(:name, __MODULE__)
      |> Keyword.put(:pool_size, 10)

    %{
      id: __MODULE__,
      start: {Postgrex, :start_link, [opts]}
    }
  end

  def query!(sql, params \\ []) do
    Postgrex.query!(__MODULE__, sql, params)
  end

  defp parse_url(url) do
    uri = URI.parse(url)

    {user, pass} =
      case String.split(uri.userinfo || "postgres:secret", ":", parts: 2) do
        [u, p] -> {u, p}
        [u] -> {u, ""}
      end

    [
      hostname: uri.host || "localhost",
      port: uri.port || 5432,
      username: user,
      password: pass,
      database: String.trim_leading(uri.path || "/postgres", "/")
    ]
  end
end
