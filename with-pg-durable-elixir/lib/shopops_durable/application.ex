defmodule ShopopsDurable.Application do
  use Application

  @impl true
  def start(_type, _args) do
    port = String.to_integer(System.get_env("PORT") || "3005")

    children = [
      ShopopsDurable.Db,
      {Task, fn -> boot() end},
      {Bandit, plug: ShopopsDurable.Router, port: port, scheme: :http}
    ]

    opts = [strategy: :one_for_one, name: ShopopsDurable.Supervisor]
    Supervisor.start_link(children, opts)
  end

  defp boot do
    Process.sleep(500)
    ShopopsDurable.Durable.ensure_api_jobs!()
    ShopopsDurable.Durable.wait_ready!()
    :ok
  end
end
